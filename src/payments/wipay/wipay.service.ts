import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, Repository } from 'typeorm';
import { randomBytes, randomUUID } from 'crypto';
import { WIPAY_CONFIG, WipayConfig } from './wipay.config';
import { WipayClient, WipayPaymentResult } from './wipay.client';
import { WipaySignatureVerifier } from './wipay.signature';
import { WipayCallbackDto } from './dto/wipay-callback.dto';
import { describeStatusReason } from './wipay.status-codes';
import {
  PaymentTransaction,
  PaymentTransactionStatus as TxStatus,
  PaymentTransactionType,
} from '../models/payment-transaction.entity';
import { Order } from '../../sales/orders/models/order.entity';
import { PaymentHealthService } from '../../sales/payment-methods/payment-health.service';
import { PaymentMethodsService } from '../../sales/payment-methods/payment-methods.service';
import { NotificationsService } from '../../notifications/notification.service';
import { NotificationType } from '../../notifications/models/notification.entity';
import { Role } from '../../users/models/role.enum';
import { isOnlinePaymentMethod } from './wipay.config';
import { OrderStatus } from '../../sales/orders/models/order-status.enum';
import { OrderPayment } from '../../sales/orders/models/order-payment.entity';
import { OrdersService } from '../../sales/orders/orders.service';
import { ProductsService } from '../../catalog/products/products.service';

/** Valores de order_payments.paymentStatus usados nos pagamentos online */
export enum OnlinePaymentStatus {
  Awaiting = 'awaiting_payment',
  Paid = 'paid',
  Failed = 'failed',
  Expired = 'expired',
}

export interface CheckoutResult {
  checkoutUrl: string;
  token: string;
  expiresAt: Date;
}

export interface PaymentStatusView {
  token: string;
  /** reference_id enviado à WiPay (o cliente vê-o na página da WiPay) */
  reference: string;
  status: TxStatus;
  statusReason?: string | null;
  message: string;
  orderNumber?: string;
  orderStatus: OrderStatus;
  amount: string;
  currency: string;
  canRetry: boolean;
  retryUntil: Date;
}

export type CallbackOutcome = 'processed' | 'duplicate' | 'ignored' | 'invalid-signature';

/** Reaproveita o checkout aberto há pouco tempo (duplo clique / voltar atrás) */
const REUSE_OPEN_CHECKOUT_MS = 5 * 60 * 1000;
/** Chave do advisory lock do Postgres para o job (várias réplicas da API) */
const EXPIRY_JOB_LOCK_KEY = 74_729_001;
const OPEN_STATUSES = [TxStatus.Created, TxStatus.Pending];

@Injectable()
export class WipayService {
  private readonly logger = new Logger(WipayService.name);

  constructor(
    @Inject(WIPAY_CONFIG) private readonly config: WipayConfig,
    @InjectRepository(PaymentTransaction)
    private readonly transactions: Repository<PaymentTransaction>,
    private readonly dataSource: DataSource,
    private readonly client: WipayClient,
    private readonly signature: WipaySignatureVerifier,
    private readonly ordersService: OrdersService,
    private readonly productsService: ProductsService,
    private readonly health: PaymentHealthService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- checkout

  /** Inicia o pagamento de uma encomenda acabada de criar no website */
  async startCheckout(orderId: number, contactEmail: string): Promise<CheckoutResult> {
    const order = await this.findOrder(orderId);
    if (!order || order.contactEmail.trim().toLowerCase() !== contactEmail.trim().toLowerCase()) {
      // Mesma resposta para "não existe" e "email errado": não revela encomendas
      throw new NotFoundException(['order not found']);
    }
    return this.openCheckout(order);
  }

  /** Nova tentativa a partir da página de estado (o token prova que o cliente iniciou o pagamento) */
  async retryCheckout(token: string): Promise<CheckoutResult> {
    const tx = await this.findByToken(token);
    const order = await this.findOrder(tx.orderId);
    if (!order) throw new NotFoundException(['order not found']);
    return this.openCheckout(order);
  }

  private async openCheckout(order: Order): Promise<CheckoutResult> {
    this.assertEnabled();
    if (!this.isWipayOrder(order)) {
      throw new ConflictException(['order is not paid online']);
    }
    // Desligada no admin (ex.: WiPay em baixo): não abrir novos checkouts
    if (order.payment?.method && order.payment.method.enabledWeb === false) {
      throw new ServiceUnavailableException(['online payments are temporarily unavailable']);
    }
    // Pausa automática depois de várias falhas seguidas da WiPay
    if (await this.health.isPaused()) {
      throw new ServiceUnavailableException(['online payments are temporarily unavailable']);
    }
    if (order.status !== OrderStatus.Pending) {
      throw new ConflictException([`order is ${order.status}`]);
    }
    const existing = await this.transactions.find({
      where: { orderId: order.id, type: PaymentTransactionType.Payment },
      order: { created: 'DESC' },
    });
    if (Date.now() > this.paymentDeadline(order, existing).getTime()) {
      throw new ConflictException(['payment window expired']);
    }
    if (existing.some((t) => t.status === TxStatus.Accepted)) {
      throw new ConflictException(['order already paid']);
    }
    const open = existing.find(
      (t) =>
        t.status === TxStatus.Pending &&
        t.checkoutUrl &&
        Date.now() - new Date(t.created).getTime() < REUSE_OPEN_CHECKOUT_MS,
    );
    if (open) {
      return { checkoutUrl: open.checkoutUrl as string, token: open.publicToken, expiresAt: open.expiresAt };
    }

    // A WiPay assina o callback com o token de assinatura mais recente: garantir que já existe e está guardado
    await this.signature.prepare().catch((error: Error) =>
      this.logger.error(`Token de assinatura WiPay indisponível: ${error.message}`),
    );

    const amount = this.orderAmount(order);
    const tx = this.transactions.create({
      orderId: order.id,
      provider: 'wipay',
      type: PaymentTransactionType.Payment,
      referenceId: this.newReference(order),
      publicToken: randomUUID(),
      status: TxStatus.Created,
      amount,
      currency: this.config.currency,
      customer: this.normalizeCustomer(order.contactPhone, order.id),
      expiresAt: new Date(Date.now() + this.config.attemptTtlMinutes * 60_000),
    });
    await this.transactions.save(tx);

    const returnUrl = this.returnUrl(tx.publicToken);
    const result: WipayPaymentResult = await this.client
      .createPayment({
        amount,
        currency: this.config.currency,
        customer: tx.customer as string,
        reference_id: tx.referenceId,
        callback_url: this.config.callbackUrl as string,
        success_url: returnUrl,
        failure_url: returnUrl ? `${returnUrl}&result=failure` : undefined,
      })
      .catch((error: Error) => ({ ok: false as const, status: 0, code: 'NETWORK', message: error.message }));

    if (!('checkoutUrl' in result)) {
      await this.transactions.update(tx.id, {
        status: TxStatus.Error,
        requestError: `${result.code}: ${result.message}`.slice(0, 1000),
        finalizedAt: new Date(),
      });
      this.logger.error(`WiPay recusou o pagamento da encomenda ${order.id}: ${result.code} ${result.message}`);
      // Falha do lado da WiPay (rede, 5xx, limite): conta para a pausa automática; erros de dados (4xx) não
      if (result.status === 0 || result.status >= 500 || result.status === 429) {
        await this.onProviderFailure(`${result.code}: ${result.message}`);
      }
      if (result.status === 429) {
        throw new ServiceUnavailableException(['payment provider busy, try again shortly']);
      }
      throw new BadGatewayException(['payment provider unavailable']);
    }

    await this.transactions.update(tx.id, { status: TxStatus.Pending, checkoutUrl: result.checkoutUrl });
    await this.health.recordSuccess();
    await this.setPaymentStatus(order, OnlinePaymentStatus.Awaiting);
    return { checkoutUrl: result.checkoutUrl, token: tx.publicToken, expiresAt: tx.expiresAt };
  }

  // ------------------------------------------------------------------ status

  async getStatus(token: string): Promise<PaymentStatusView> {
    const tx = await this.findByToken(token);
    const order = await this.findOrder(tx.orderId);
    if (!order) throw new NotFoundException(['order not found']);
    const attempts = await this.transactions.find({ where: { orderId: order.id, type: PaymentTransactionType.Payment } });
    const retryUntil = this.paymentDeadline(order, attempts);
    const paid = attempts.some((t) => t.status === TxStatus.Accepted);
    return {
      token: tx.publicToken,
      reference: tx.referenceId,
      status: tx.status,
      statusReason: tx.statusReason,
      message: this.statusMessage(tx),
      orderNumber: order.order_number,
      orderStatus: order.status,
      amount: tx.amount,
      currency: tx.currency,
      canRetry:
        !paid &&
        order.status === OrderStatus.Pending &&
        Date.now() < retryUntil.getTime() &&
        !OPEN_STATUSES.includes(tx.status),
      retryUntil,
    };
  }

  // ---------------------------------------------------------------- callback

  async handleCallback(rawBody: Buffer | undefined, signature: string | undefined): Promise<CallbackOutcome> {
    if (!(await this.signature.verify(rawBody, signature))) {
      return 'invalid-signature';
    }
    const payload = this.parsePayload(rawBody as Buffer);
    if (!payload?.reference_id || !payload?.status) {
      this.logger.warn('Callback WiPay sem reference_id/status');
      return 'ignored';
    }

    const tx = await this.transactions.findOne({ where: { referenceId: payload.reference_id } });
    if (!tx) {
      // Pode ser de outro ambiente com as mesmas credenciais: responde 2xx para a WiPay parar
      this.logger.warn(`Callback WiPay para referência desconhecida ${payload.reference_id}`);
      return 'ignored';
    }
    await this.transactions.increment({ id: tx.id }, 'callbackCount', 1);

    const finalStatus = payload.status === 'accepted' ? TxStatus.Accepted : TxStatus.Rejected;
    // Transição atómica: só a primeira entrega processa (retries e réplicas concorrentes ficam de fora)
    const transition = await this.dataSource
      .createQueryBuilder()
      .update(PaymentTransaction)
      .set({
        status: finalStatus,
        statusReason: payload.status_reason ?? null,
        processor: payload.processor ?? null,
        providerTransactionId: payload.id ?? null,
        callbackPayload: payload as any,
        finalizedAt: payload.status_datetime ? new Date(payload.status_datetime) : new Date(),
      })
      .where('id = :id', { id: tx.id })
      .andWhere('status IN (:...open)', { open: [...OPEN_STATUSES, TxStatus.Expired] })
      .callListeners(false)
      .execute();
    if (!transition.affected) {
      return 'duplicate';
    }

    if (finalStatus === TxStatus.Rejected) {
      await this.onRejected(tx);
    } else {
      await this.onAccepted(tx, payload);
    }
    return 'processed';
  }

  private async onRejected(tx: PaymentTransaction) {
    const order = await this.findOrder(tx.orderId);
    if (order && order.status === OrderStatus.Pending) {
      // A encomenda fica pendente até ao fim da janela para o cliente tentar de novo
      await this.setPaymentStatus(order, OnlinePaymentStatus.Failed);
    }
  }

  private async onAccepted(tx: PaymentTransaction, payload: WipayCallbackDto) {
    const amountOk =
      Math.abs(Number(payload.amount) - Number(tx.amount)) < 0.005 &&
      (payload.currency || '').toLowerCase() === tx.currency.toLowerCase();
    if (!amountOk) {
      await this.flagForReview(tx, `valor pago ${payload.amount} ${payload.currency} ≠ ${tx.amount} ${tx.currency}`);
      return;
    }

    const otherPaid = await this.transactions
      .createQueryBuilder('t')
      .where('t.orderId = :orderId', { orderId: tx.orderId })
      .andWhere('t.id <> :id', { id: tx.id })
      .andWhere('t.status = :accepted', { accepted: TxStatus.Accepted })
      .getCount();
    if (otherPaid > 0) {
      await this.flagForReview(tx, 'pagamento duplicado: a encomenda já estava paga (reembolsar)');
      return;
    }

    const order = await this.findOrder(tx.orderId);
    if (!order) return;

    // O cliente mudou para pagamento na entrega e mesmo assim pagou online: decidir à mão
    if (!this.isWipayOrder(order)) {
      await this.flagForReview(
        tx,
        `pago online depois de mudar para ${order.payment?.method?.name || 'outro método'} (reembolsar ou atualizar a encomenda)`,
      );
      return;
    }

    if (order.status === OrderStatus.Pending) {
      // Paga = em curso (open) + paymentStatus paid; 'confirmed' é o fecho da encomenda depois da entrega
      const confirmed = await this.transitionOrder(order.id, OrderStatus.Pending, OrderStatus.Open);
      if (confirmed) {
        await this.setPaymentStatus(order, OnlinePaymentStatus.Paid);
        this.notifyPaid(order.id);
      }
      return;
    }

    if (order.status === OrderStatus.Cancelled || order.status === OrderStatus.Failed) {
      // Pagamento chegou depois de a encomenda expirar: reativa se ainda houver stock
      if (await this.productsService.checkProductsStocks(order.items)) {
        const revived = await this.transitionOrder(order.id, order.status, OrderStatus.Open);
        if (revived) {
          await this.productsService.updateProductsStocks('subtract', order.items);
          await this.setPaymentStatus(order, OnlinePaymentStatus.Paid);
          this.notifyPaid(order.id);
          return;
        }
      }
      await this.flagForReview(tx, `pago com a encomenda ${order.status} e sem stock (reembolsar)`);
      return;
    }

    // open/delivered/confirmed sem outra transação aceite: marca como pago
    await this.setPaymentStatus(order, OnlinePaymentStatus.Paid);
  }

  // ----------------------------------------------------- trocar de método

  /**
   * O cliente não conseguiu pagar online (ex.: WiPay em baixo) e passa a MESMA encomenda
   * para um método na entrega, sem refazer o carrinho. Prova de posse: token público ou id + email.
   */
  async switchToOfflineMethod(
    ref: { token?: string; orderId?: number; contactEmail?: string },
    methodId: number,
  ): Promise<{ orderId: number; orderNumber?: string; paymentMethod: string }> {
    let order: Order | null = null;
    if (ref.token) {
      const tx = await this.findByToken(ref.token);
      order = await this.findOrder(tx.orderId);
    } else if (ref.orderId && ref.contactEmail) {
      order = await this.findOrder(ref.orderId);
      if (order && order.contactEmail.trim().toLowerCase() !== ref.contactEmail.trim().toLowerCase()) order = null;
    }
    if (!order) throw new NotFoundException(['order not found']);
    if (!this.isWipayOrder(order)) throw new ConflictException(['order is not paid online']);
    if (order.status !== OrderStatus.Pending) throw new ConflictException([`order is ${order.status}`]);

    const attempts = await this.transactions.find({ where: { orderId: order.id, type: PaymentTransactionType.Payment } });
    if (attempts.some((t) => t.status === TxStatus.Accepted)) throw new ConflictException(['order already paid']);

    const method = await this.paymentMethods.getMethod(methodId);
    if (isOnlinePaymentMethod(method.name)) throw new BadRequestException(['choose a payment method on delivery']);
    if (!(await this.paymentMethods.isAvailableOnWebNow(method))) {
      throw new BadRequestException(['Este método de pagamento está temporariamente indisponível. Escolha outro método.']);
    }

    await this.dataSource
      .getRepository(OrderPayment)
      .update(order.payment.id, { method: { id: method.id } as any, paymentStatus: 'pending' });
    // Tentativas abertas deixam de contar; um pagamento tardio vai para revisão (ver onAccepted)
    await this.dataSource
      .createQueryBuilder()
      .update(PaymentTransaction)
      .set({ status: TxStatus.Expired, finalizedAt: new Date() })
      .where('"orderId" = :id', { id: order.id })
      .andWhere('status IN (:...open)', { open: OPEN_STATUSES })
      .callListeners(false)
      .execute();

    this.logger.log(`Encomenda ${order.order_number ?? order.id} passou de pagamento online para ${method.name}`);
    // A encomenda passa a valer: email ao cliente e avisos às lojas/equipa (adiados até aqui)
    this.notifyPaid(order.id);
    return { orderId: order.id, orderNumber: order.order_number, paymentMethod: method.name };
  }

  // ------------------------------------------------- pausa automática (breaker)

  private async onProviderFailure(error: string) {
    const tripped = await this.health.recordFailure(error);
    if (!tripped) return;
    for (const role of [Role.Admin, Role.Manager]) {
      await this.notifications
        .notifyUsersByRole({
          role,
          title: 'Pagamento online em pausa (WiPay)',
          message:
            'A WiPay falhou várias vezes seguidas. O pagamento online ficou escondido no website durante 15 minutos; os clientes podem pagar na entrega. Pode reativar em Métodos de pagamento.',
          type: NotificationType.SYSTEM,
          actionUrl: '/sales/payment-methods',
        })
        .catch((e: Error) => this.logger.warn(`Aviso de pausa da WiPay falhou: ${e.message}`));
    }
  }

  // ------------------------------------------------------------ expiração (job)

  @Cron(CronExpression.EVERY_MINUTE, { name: 'wipay-expiry' })
  async runExpiryJob(): Promise<void> {
    if (!this.config.enabled) return;
    // Com várias réplicas só uma corre o job de cada vez
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const [{ locked }] = await runner.query('SELECT pg_try_advisory_lock($1) AS locked', [EXPIRY_JOB_LOCK_KEY]);
      if (!locked) return;
      try {
        await this.expireAttempts();
        await this.cancelUnpaidOrders();
      } finally {
        await runner.query('SELECT pg_advisory_unlock($1)', [EXPIRY_JOB_LOCK_KEY]);
      }
    } catch (error) {
      this.logger.error(`Job de expiração WiPay falhou: ${(error as Error).message}`);
    } finally {
      await runner.release();
    }
  }

  /** Tentativas sem callback dentro do prazo passam a expired (callback tardio ainda é aceite) */
  async expireAttempts(now = new Date()): Promise<number> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(PaymentTransaction)
      .set({ status: TxStatus.Expired, finalizedAt: now })
      .where('status IN (:...open)', { open: OPEN_STATUSES })
      .andWhere('"expiresAt" < :now', { now })
      .callListeners(false)
      .execute();
    return result.affected || 0;
  }

  /** Encomendas WiPay por pagar depois da janela de pagamento são canceladas e o stock devolvido */
  async cancelUnpaidOrders(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.config.paymentWindowMinutes * 60_000);
    const candidates = await this.dataSource
      .getRepository(Order)
      .createQueryBuilder('o')
      .innerJoin('o.payment', 'p')
      .innerJoin('p.method', 'm')
      .where('o.status = :pending', { pending: OrderStatus.Pending })
      .andWhere('LOWER(m.name) = :name', { name: this.config.paymentMethodName })
      .andWhere('o.created < :cutoff', { cutoff })
      .select(['o.id'])
      .getMany();

    let cancelled = 0;
    for (const { id } of candidates) {
      const attempts = await this.transactions.find({ where: { orderId: id, type: PaymentTransactionType.Payment } });
      // paga, ou tentativa ainda em curso (espera pelo callback ou pela expiração da tentativa)
      if (attempts.some((t) => t.status === TxStatus.Accepted || OPEN_STATUSES.includes(t.status))) continue;

      const order = await this.findOrder(id);
      if (!order) continue;
      // tentativa sem resposta da WiPay (ex.: referência por pagar no ATM): prazo alargado
      if (now.getTime() < this.paymentDeadline(order, attempts).getTime()) continue;
      if (await this.transitionOrder(id, OrderStatus.Pending, OrderStatus.Cancelled)) {
        await this.dataSource
          .createQueryBuilder()
          .update(Order)
          .set({ cancellationReason: 'online_not_paid' } as any)
          .where('id = :id', { id })
          .callListeners(false)
          .execute();
        await this.productsService.updateProductsStocks('add', order.items);
        await this.setPaymentStatus(order, OnlinePaymentStatus.Expired);
        cancelled++;
        this.logger.log(`Encomenda ${order.order_number ?? id} cancelada: pagamento WiPay não concluído`);
      }
    }
    return cancelled;
  }

  // ----------------------------------------------------------------- helpers

  isWipayOrder(order: Order): boolean {
    return (order.payment?.method?.name || '').toLowerCase() === this.config.paymentMethodName;
  }

  orderAmount(order: Order): string {
    const items = (order.items || []).reduce((sum, i) => sum + Number(i.price) * Number(i.quantity), 0);
    const delivery = Number(order.delivery?.price || 0);
    return (Math.round((items + delivery) * 100) / 100).toFixed(2);
  }

  /** WiPay quer o telemóvel do cliente: 9 dígitos, sem indicativo */
  normalizeCustomer(phone: string | undefined, orderId: number): string {
    const digits = (phone || '').replace(/\D/g, '');
    const local = digits.length === 12 && digits.startsWith('244') ? digits.slice(3) : digits;
    return /^9\d{8}$/.test(local) ? local : `ENC${orderId}`;
  }

  private newReference(order: Order): string {
    // Único entre ambientes que partilham as mesmas credenciais (ex.: local e staging no sandbox)
    return `ENC-${order.id}-${randomBytes(4).toString('hex')}`.toUpperCase();
  }

  /**
   * Prazo para pagar: 30 min por defeito. Se uma tentativa ficou sem resposta da WiPay (nem aceite nem
   * rejeitada — é o caso da referência Multicaixa por pagar), o prazo passa a 2 h.
   */
  paymentDeadline(order: Order, attempts: PaymentTransaction[] = []): Date {
    const unanswered = attempts.some(
      (t) => t.callbackCount === 0 && [...OPEN_STATUSES, TxStatus.Expired].includes(t.status),
    );
    const minutes = unanswered ? this.config.unansweredWindowMinutes : this.config.paymentWindowMinutes;
    return new Date(new Date(order.created).getTime() + minutes * 60_000);
  }

  private returnUrl(token: string): string | undefined {
    if (!this.config.returnUrl) return undefined;
    const sep = this.config.returnUrl.includes('?') ? '&' : '?';
    return `${this.config.returnUrl}${sep}token=${token}`;
  }

  private statusMessage(tx: PaymentTransaction): string {
    switch (tx.status) {
      case TxStatus.Accepted:
        return 'Pagamento confirmado.';
      case TxStatus.Created:
      case TxStatus.Pending:
        return 'A aguardar a confirmação do pagamento.';
      case TxStatus.Expired:
        return 'Não recebemos a confirmação do pagamento a tempo.';
      case TxStatus.Error:
        return 'Não foi possível iniciar o pagamento.';
      default:
        return describeStatusReason(tx.statusReason);
    }
  }

  private async findByToken(token: string): Promise<PaymentTransaction> {
    if (!/^[0-9a-f-]{36}$/i.test(token || '')) throw new NotFoundException(['payment not found']);
    const tx = await this.transactions.findOne({ where: { publicToken: token } });
    if (!tx) throw new NotFoundException(['payment not found']);
    return tx;
  }

  private async findOrder(id: number): Promise<Order | null> {
    return this.dataSource.getRepository(Order).findOne({
      where: { id },
      relations: ['items', 'items.product', 'delivery', 'payment', 'payment.method'],
    });
  }

  /** Muda o estado só se ainda estiver no estado esperado (sem subscribers: o stock é tratado aqui) */
  private async transitionOrder(id: number, from: OrderStatus, to: OrderStatus): Promise<boolean> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(Order)
      .set({ status: to })
      .where('id = :id', { id })
      .andWhere('status = :from', { from })
      .callListeners(false)
      .execute();
    return (result.affected || 0) > 0;
  }

  private async setPaymentStatus(order: Order, status: OnlinePaymentStatus) {
    if (!order.payment?.id) return;
    await this.dataSource.getRepository(OrderPayment).update(order.payment.id, { paymentStatus: status });
  }

  private async flagForReview(tx: PaymentTransaction, reason: string) {
    this.logger.error(`Pagamento WiPay ${tx.referenceId} precisa de revisão: ${reason}`);
    await this.transactions.update(tx.id, { needsReview: true, reviewReason: reason.slice(0, 255) });
  }

  /** Email/notificações fora do pedido do callback (a WiPay quer resposta em < 15 s) */
  private notifyPaid(orderId: number) {
    setImmediate(async () => {
      try {
        const order = await this.ordersService.getOrder(orderId);
        await this.ordersService.sendOrderPlacedNotifications(order);
      } catch (error) {
        this.logger.error(`Notificações da encomenda ${orderId} falharam: ${(error as Error).message}`);
      }
    });
  }

  private parsePayload(rawBody: Buffer): WipayCallbackDto | null {
    try {
      return JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null;
    }
  }

  private assertEnabled() {
    if (!this.client.isConfigured()) {
      throw new ServiceUnavailableException(['online payments are not available']);
    }
  }
}
