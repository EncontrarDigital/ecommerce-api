import { visibleActorName } from '../../super-admin/super-admin';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { WIPAY_CONFIG, WipayConfig } from '../wipay/wipay.config';
import { WipayClient, WipayCashoutResult } from '../wipay/wipay.client';

type WipayCashoutFailure = Extract<WipayCashoutResult, { ok: false }>;
import { WipaySignatureVerifier } from '../wipay/wipay.signature';
import {
  PaymentTransaction,
  PaymentTransactionStatus,
  PaymentTransactionType,
} from '../models/payment-transaction.entity';
import {
  CASHOUT_COMMITTED_STATUSES,
  CashoutKind,
  CashoutStatus,
  WipayCashout,
} from '../models/wipay-cashout.entity';
import { isValidAngolanIban, maskIban, normalizeIban } from './iban';

export interface CashoutView {
  id: number;
  created: Date;
  kind: CashoutKind;
  referenceId: string;
  providerCashoutId?: string | null;
  orderId?: number | null;
  orderNumber?: string;
  paymentTransactionId?: number | null;
  paymentReference?: string;
  amount: string;
  iban: string;
  beneficiaryName?: string | null;
  status: CashoutStatus;
  statusReason?: string | null;
  statusMessage: string;
  statusAt?: Date | null;
  requestError?: string | null;
  callbackCount: number;
  requestedBy?: string | null;
  note?: string | null;
}

export interface CashoutSummary {
  enabled: boolean;
  companyIban?: string;
  companyAccountName?: string;
  dailyLimit: string;
  usedToday: string;
  remainingToday: string;
  unknownCount: number;
}

export interface RefundInfo {
  paymentTransactionId: number;
  paymentReference: string;
  orderId: number;
  paid: string;
  refunded: string;
  inProgress: string;
  refundable: string;
}

export interface CashoutCallbackPayload {
  id?: string;
  reference_id?: string;
  iban?: string;
  amount?: string;
  status?: string;
  status_datetime?: string;
  status_reason?: string;
}

export type CashoutCallbackOutcome = 'processed' | 'duplicate' | 'ignored' | 'invalid-signature';

type Actor = { email?: string; firstName?: string } | null | undefined;

const FINAL_STATUSES: Record<string, CashoutStatus> = {
  accepted: CashoutStatus.Accepted,
  rejected: CashoutStatus.Rejected,
  failed: CashoutStatus.Failed,
};

const STATUS_MESSAGES: Record<CashoutStatus, string> = {
  [CashoutStatus.Requested]: 'Pedido aceite pela WiPay, à espera da confirmação do banco.',
  [CashoutStatus.Accepted]: 'Dinheiro enviado para o IBAN.',
  [CashoutStatus.Rejected]: 'O banco recusou (conta inválida ou desactivada). Nada foi enviado.',
  [CashoutStatus.Failed]: 'O processador falhou. Confirmar no portal WiPay antes de repetir.',
  [CashoutStatus.Error]: 'A WiPay recusou o pedido. Nada foi enviado.',
  [CashoutStatus.Unknown]: 'Sem resposta da WiPay: confirmar no portal se o levantamento existe.',
};

/** Serializa a criação (limite diário e valor reembolsável) entre pedidos e réplicas */
const CASHOUT_LOCK_KEY = 74_729_002;
const LUANDA_DAY_START = `(date_trunc('day', now() AT TIME ZONE 'Africa/Luanda') AT TIME ZONE 'Africa/Luanda')`;

@Injectable()
export class CashoutsService {
  private readonly logger = new Logger(CashoutsService.name);

  constructor(
    @Inject(WIPAY_CONFIG) private readonly config: WipayConfig,
    @InjectRepository(WipayCashout) private readonly cashouts: Repository<WipayCashout>,
    @InjectRepository(PaymentTransaction) private readonly transactions: Repository<PaymentTransaction>,
    private readonly dataSource: DataSource,
    private readonly client: WipayClient,
    private readonly signature: WipaySignatureVerifier,
  ) {}

  isEnabled(): boolean {
    return this.client.isConfigured() && /^https:\/\//i.test(this.config.cashoutCallbackUrl || '');
  }

  async summary(): Promise<CashoutSummary> {
    const used = await this.usedToday(this.cashouts.manager);
    const limit = this.config.cashoutDailyLimit;
    return {
      enabled: this.isEnabled(),
      companyIban: this.config.companyIban ? maskIban(this.config.companyIban) : undefined,
      companyAccountName: this.config.companyAccountName,
      dailyLimit: limit.toFixed(2),
      usedToday: used.toFixed(2),
      remainingToday: Math.max(0, limit - used).toFixed(2),
      unknownCount: await this.cashouts.count({ where: { status: CashoutStatus.Unknown } }),
    };
  }

  async list(filters: { kind?: CashoutKind; status?: CashoutStatus; search?: string; page?: number; perPage?: number }) {
    const page = Math.max(1, filters.page || 1);
    const perPage = Math.min(100, Math.max(1, filters.perPage || 25));
    const qb = this.cashouts
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.order', 'o')
      .leftJoinAndSelect('c.paymentTransaction', 'p')
      .orderBy('c.created', 'DESC')
      .skip((page - 1) * perPage)
      .take(perPage);
    if (filters.kind) qb.andWhere('c.kind = :kind', { kind: filters.kind });
    if (filters.status) qb.andWhere('c.status = :status', { status: filters.status });
    if (filters.search) {
      qb.andWhere('(c.referenceId ILIKE :q OR o.order_number ILIKE :q OR c.beneficiaryName ILIKE :q)', {
        q: `%${filters.search.trim()}%`,
      });
    }
    const [rows, total] = await qb.getManyAndCount();
    return { data: rows.map((c) => this.toView(c)), total, page, perPage };
  }

  async forOrder(orderId: number): Promise<CashoutView[]> {
    const rows = await this.cashouts.find({
      where: { orderId },
      relations: ['order', 'paymentTransaction'],
      order: { created: 'ASC' },
    });
    return rows.map((c) => this.toView(c));
  }

  async refundInfo(paymentTransactionId: number): Promise<RefundInfo> {
    const tx = await this.transactions.findOne({ where: { id: paymentTransactionId } });
    if (!tx) throw new NotFoundException(['payment transaction not found']);
    return this.computeRefundInfo(this.cashouts.manager, tx);
  }

  /** Levantamento para o IBAN da empresa (nunca para outro IBAN) */
  async createWithdrawal(amountInput: string | number, note: string | undefined, actor: Actor): Promise<CashoutView> {
    this.assertEnabled();
    if (!this.config.companyIban || !isValidAngolanIban(this.config.companyIban)) {
      throw new ServiceUnavailableException(['company IBAN is not configured']);
    }
    const amount = this.parseAmount(amountInput);
    return this.create(
      {
        kind: CashoutKind.Withdrawal,
        amount,
        iban: normalizeIban(this.config.companyIban),
        beneficiaryName: this.config.companyAccountName || null,
        note,
      },
      actor,
    );
  }

  /** Reembolso de um pagamento online aceite, até ao valor pago menos os reembolsos já feitos/em curso */
  async createRefund(
    input: { paymentTransactionId: number; amount: string | number; iban: string; beneficiaryName: string; note?: string },
    actor: Actor,
  ): Promise<CashoutView> {
    this.assertEnabled();
    const amount = this.parseAmount(input.amount);
    if (!isValidAngolanIban(input.iban)) {
      throw new BadRequestException(['invalid IBAN: must be AO06 followed by 21 digits with valid check digits']);
    }
    const name = (input.beneficiaryName || '').trim();
    if (name.length < 3) throw new BadRequestException(['beneficiary name is required']);
    return this.create(
      {
        kind: CashoutKind.Refund,
        amount,
        iban: normalizeIban(input.iban),
        beneficiaryName: name.slice(0, 120),
        paymentTransactionId: input.paymentTransactionId,
        note: input.note,
      },
      actor,
    );
  }

  /** Callback da WiPay com o resultado final do levantamento */
  async handleCallback(rawBody: Buffer | undefined, signature: string | undefined): Promise<CashoutCallbackOutcome> {
    if (!(await this.signature.verify(rawBody, signature))) {
      return 'invalid-signature';
    }
    let payload: CashoutCallbackPayload | null = null;
    try {
      payload = JSON.parse((rawBody as Buffer).toString('utf8'));
    } catch {
      payload = null;
    }
    const finalStatus = payload?.status ? FINAL_STATUSES[payload.status] : undefined;
    if (!payload?.reference_id || !finalStatus) {
      this.logger.warn('Callback de levantamento WiPay sem reference_id/status válido');
      return 'ignored';
    }
    const cashout = await this.cashouts.findOne({ where: { referenceId: payload.reference_id } });
    if (!cashout) {
      this.logger.warn(`Callback de levantamento para referência desconhecida ${payload.reference_id}`);
      return 'ignored';
    }
    await this.cashouts.increment({ id: cashout.id }, 'callbackCount', 1);

    if (payload.amount !== undefined && Math.abs(Number(payload.amount) - Number(cashout.amount)) >= 0.005) {
      this.logger.error(`Levantamento ${cashout.referenceId}: valor no callback ${payload.amount} ≠ ${cashout.amount}`);
    }

    const transition = await this.dataSource
      .createQueryBuilder()
      .update(WipayCashout)
      .set({
        status: finalStatus,
        statusReason: payload.status_reason ?? null,
        statusAt: payload.status_datetime ? new Date(payload.status_datetime) : new Date(),
        providerCashoutId: payload.id ?? cashout.providerCashoutId ?? null,
        callbackPayload: payload as any,
      })
      .where('id = :id', { id: cashout.id })
      .andWhere('status IN (:...open)', { open: [CashoutStatus.Requested, CashoutStatus.Unknown] })
      .callListeners(false)
      .execute();
    if (!transition.affected) return 'duplicate';

    this.logger.log(`Levantamento ${cashout.referenceId} (${cashout.kind}, ${cashout.amount} Kz): ${finalStatus}`);
    if (finalStatus === CashoutStatus.Accepted && cashout.kind === CashoutKind.Refund && cashout.paymentTransactionId) {
      await this.closeReviewIfRefunded(cashout);
    }
    return 'processed';
  }

  /** Fecha à mão um levantamento sem resposta, depois de confirmado no portal WiPay */
  async resolveUnknown(id: number, status: CashoutStatus, note: string, actor: Actor): Promise<CashoutView> {
    const text = (note || '').trim();
    if (text.length < 3) throw new BadRequestException(['note is required']);
    if (![CashoutStatus.Accepted, CashoutStatus.Rejected, CashoutStatus.Failed].includes(status)) {
      throw new BadRequestException(['status must be accepted, rejected or failed']);
    }
    const cashout = await this.cashouts.findOne({ where: { id } });
    if (!cashout) throw new NotFoundException(['cashout not found']);
    if (cashout.status !== CashoutStatus.Unknown) throw new BadRequestException(['only unknown cashouts can be resolved']);

    const who = this.actorName(actor);
    await this.cashouts.update(
      { id, status: CashoutStatus.Unknown },
      {
        status,
        statusAt: new Date(),
        note: [cashout.note, `Resolvido por ${who}: ${text}`].filter(Boolean).join('\n').slice(0, 2000),
      },
    );
    if (status === CashoutStatus.Accepted && cashout.kind === CashoutKind.Refund) {
      await this.closeReviewIfRefunded(cashout);
    }
    return this.view(id);
  }

  private async create(
    input: {
      kind: CashoutKind;
      amount: number;
      iban: string;
      beneficiaryName?: string | null;
      paymentTransactionId?: number;
      note?: string;
    },
    actor: Actor,
  ): Promise<CashoutView> {
    // 1) Reserva: valida limites e grava o pedido antes de falar com a WiPay
    const cashout = await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock($1)', [CASHOUT_LOCK_KEY]);

      const remaining = this.config.cashoutDailyLimit - (await this.usedToday(manager));
      if (input.amount > remaining + 0.0001) {
        throw new BadRequestException([`daily cashout limit exceeded: ${Math.max(0, remaining).toFixed(2)} AOA left today`]);
      }

      let orderId: number | null = null;
      if (input.kind === CashoutKind.Refund) {
        const tx = await manager.findOne(PaymentTransaction, { where: { id: input.paymentTransactionId } });
        if (!tx) throw new NotFoundException(['payment transaction not found']);
        if (tx.type !== PaymentTransactionType.Payment || tx.status !== PaymentTransactionStatus.Accepted) {
          throw new BadRequestException(['only accepted online payments can be refunded']);
        }
        const info = await this.computeRefundInfo(manager, tx);
        if (input.amount > Number(info.refundable) + 0.0001) {
          throw new BadRequestException([`refund exceeds refundable amount (${info.refundable} AOA)`]);
        }
        orderId = tx.orderId;
      }

      return manager.save(
        manager.create(WipayCashout, {
          kind: input.kind,
          referenceId: this.newReference(input.kind),
          orderId,
          paymentTransactionId: input.paymentTransactionId ?? null,
          amount: input.amount.toFixed(2),
          iban: input.iban,
          beneficiaryName: input.beneficiaryName ?? null,
          status: CashoutStatus.Requested,
          requestedBy: this.actorName(actor),
          note: (input.note || '').trim().slice(0, 2000) || null,
        }),
      );
    });

    // 2) A WiPay assina o callback com o token de assinatura mais recente: garantir que existe
    try {
      await this.signature.prepare();
    } catch (error) {
      this.logger.warn(`Token de assinatura WiPay indisponível: ${(error as Error).message}`);
    }

    // 3) Pedido à WiPay
    const result = await this.client.createCashout({
      reference_id: cashout.referenceId,
      amount: cashout.amount,
      iban: cashout.iban,
      callback_url: this.config.cashoutCallbackUrl as string,
    });

    if (result.ok === true) {
      await this.cashouts.update({ id: cashout.id }, { providerCashoutId: result.id });
    } else {
      const failure = result as WipayCashoutFailure;
      const status = failure.unknown ? CashoutStatus.Unknown : CashoutStatus.Error;
      const detail = [
        `${failure.code}: ${failure.message}`,
        failure.remaining !== undefined ? `restante hoje: ${failure.remaining} AOA` : '',
        failure.retryAfter ? `tentar de novo dentro de ${failure.retryAfter} s` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      this.logger.warn(`Levantamento ${cashout.referenceId} não criado (${status}): ${detail}`);
      // Só se ainda estiver "requested": um callback pode já ter chegado
      await this.cashouts.update(
        { id: cashout.id, status: CashoutStatus.Requested },
        { status, requestError: detail.slice(0, 2000) },
      );
    }
    return this.view(cashout.id);
  }

  private async computeRefundInfo(manager: EntityManager, tx: PaymentTransaction): Promise<RefundInfo> {
    const rows: { status: CashoutStatus; total: string }[] = await manager
      .createQueryBuilder(WipayCashout, 'c')
      .select('c.status', 'status')
      .addSelect('COALESCE(SUM(c.amount), 0)', 'total')
      .where('c.paymentTransactionId = :id', { id: tx.id })
      .andWhere('c.kind = :kind', { kind: CashoutKind.Refund })
      .andWhere('c.status IN (:...st)', { st: CASHOUT_COMMITTED_STATUSES })
      .groupBy('c.status')
      .getRawMany();
    const refunded = rows.filter((r) => r.status === CashoutStatus.Accepted).reduce((s, r) => s + Number(r.total), 0);
    const inProgress = rows.filter((r) => r.status !== CashoutStatus.Accepted).reduce((s, r) => s + Number(r.total), 0);
    const paid = Number(tx.amount);
    return {
      paymentTransactionId: tx.id,
      paymentReference: tx.referenceId,
      orderId: tx.orderId,
      paid: paid.toFixed(2),
      refunded: refunded.toFixed(2),
      inProgress: inProgress.toFixed(2),
      refundable: Math.max(0, paid - refunded - inProgress).toFixed(2),
    };
  }

  /** Reembolso total aceite: fecha o alerta "precisa de revisão" do pagamento */
  private async closeReviewIfRefunded(cashout: WipayCashout) {
    const tx = await this.transactions.findOne({ where: { id: cashout.paymentTransactionId as number } });
    if (!tx?.needsReview) return;
    const info = await this.computeRefundInfo(this.cashouts.manager, tx);
    if (Number(info.refunded) + 0.0001 < Number(info.paid)) return;
    await this.transactions.update(
      { id: tx.id, needsReview: true },
      {
        needsReview: false,
        resolvedAt: new Date(),
        resolvedBy: 'WiPay (reembolso)',
        resolutionNote: `Reembolsado ${info.refunded} AOA por levantamento WiPay (${cashout.referenceId}).`,
      },
    );
  }

  private async usedToday(manager: EntityManager): Promise<number> {
    const [row] = await manager.query(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM wipay_cashouts
       WHERE status = ANY($1) AND created >= ${LUANDA_DAY_START}`,
      [CASHOUT_COMMITTED_STATUSES],
    );
    return Number(row?.total || 0);
  }

  private parseAmount(value: string | number): number {
    const text = String(value ?? '').trim().replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) <= 0) {
      throw new BadRequestException(['amount must be a number greater than zero with up to 2 decimals']);
    }
    return Number(text);
  }

  private newReference(kind: CashoutKind): string {
    const d = new Date();
    const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    return `ENC-${kind === CashoutKind.Refund ? 'RF' : 'LV'}-${ymd}-${randomBytes(4).toString('hex').toUpperCase()}`;
  }

  private actorName(actor: Actor): string {
    return visibleActorName(actor, actor?.email || actor?.firstName || 'admin').slice(0, 120);
  }

  private assertEnabled() {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException(['cashouts are not available']);
    }
  }

  private async view(id: number): Promise<CashoutView> {
    const row = await this.cashouts.findOne({ where: { id }, relations: ['order', 'paymentTransaction'] });
    if (!row) throw new NotFoundException(['cashout not found']);
    return this.toView(row);
  }

  private toView(c: WipayCashout): CashoutView {
    return {
      id: c.id,
      created: c.created,
      kind: c.kind,
      referenceId: c.referenceId,
      providerCashoutId: c.providerCashoutId,
      orderId: c.orderId,
      orderNumber: c.order?.order_number,
      paymentTransactionId: c.paymentTransactionId,
      paymentReference: c.paymentTransaction?.referenceId,
      amount: c.amount,
      iban: maskIban(c.iban),
      beneficiaryName: c.beneficiaryName,
      status: c.status,
      statusReason: c.statusReason,
      statusMessage: STATUS_MESSAGES[c.status] || c.status,
      statusAt: c.statusAt,
      requestError: c.requestError,
      callbackCount: c.callbackCount,
      requestedBy: c.requestedBy,
      note: c.note,
    };
  }
}
