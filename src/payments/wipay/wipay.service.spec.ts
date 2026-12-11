import { PaymentHealthService } from '../../sales/payment-methods/payment-health.service';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { WipayService } from './wipay.service';
import { WipayConfig } from './wipay.config';
import { PaymentTransactionStatus as TxStatus } from '../models/payment-transaction.entity';
import { OrderStatus } from '../../sales/orders/models/order-status.enum';

const config: WipayConfig = {
  enabled: true,
  apiUrl: 'https://api.wipay.ao',
  clientId: 'wp_test',
  clientSecret: 'WPS_test',
  callbackUrl: 'https://staging-api.example/webhooks/wipay',
  returnUrl: 'https://staging.example/pagamento',
  paymentMethodName: 'wipay',
  paymentWindowMinutes: 30,
  unansweredWindowMinutes: 120,
  attemptTtlMinutes: 15,
  currency: 'aoa',
  cashoutDailyLimit: 4_000_000,
};

function makeOrder(overrides: Partial<any> = {}): any {
  return {
    id: 42,
    order_number: 'ENC0042',
    created: new Date(),
    status: OrderStatus.Pending,
    contactEmail: 'Cliente@Exemplo.ao',
    contactPhone: '+244 923 000 000',
    items: [
      { price: 1500, quantity: 2, product: { id: 1 } },
      { price: 250.5, quantity: 1, product: { id: 2 } },
    ],
    delivery: { price: 1000 },
    payment: { id: 7, method: { name: 'WiPay' } },
    ...overrides,
  };
}

function makeTx(overrides: Partial<any> = {}): any {
  return {
    id: 1,
    orderId: 42,
    referenceId: 'ENC-42-ABCD',
    publicToken: '6f1b6d2c-1111-4c4c-9c9c-123456789abc',
    status: TxStatus.Pending,
    amount: '4250.50',
    currency: 'aoa',
    created: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  };
}

/** QueryBuilder de update: devolve `affected` configurável por chamada */
function updateBuilder(affectedQueue: number[]) {
  const qb: any = {};
  ['update', 'set', 'where', 'andWhere', 'callListeners'].forEach((m) => (qb[m] = jest.fn(() => qb)));
  qb.execute = jest.fn(async () => ({ affected: affectedQueue.length ? affectedQueue.shift() : 1 }));
  return qb;
}

describe('WipayService', () => {
  let service: WipayService;
  let transactions: any;
  let dataSource: any;
  let client: any;
  let signature: any;
  let ordersService: any;
  let productsService: any;
  let orderRepo: any;
  let paymentRepo: any;
  let affected: number[];
  let order: any;
  let countQb: any;

  beforeEach(() => {
    affected = [];
    order = makeOrder();
    countQb = { where: jest.fn(() => countQb), andWhere: jest.fn(() => countQb), getCount: jest.fn(async () => 0) };
    transactions = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => makeTx()),
      count: jest.fn(async () => 0),
      create: jest.fn((v) => ({ id: 1, ...v })),
      save: jest.fn(async (v) => v),
      update: jest.fn(async () => ({})),
      increment: jest.fn(async () => ({})),
      createQueryBuilder: jest.fn(() => countQb),
    };
    orderRepo = { findOne: jest.fn(async () => order) };
    paymentRepo = { update: jest.fn(async () => ({})) };
    dataSource = {
      createQueryBuilder: jest.fn(() => updateBuilder(affected)),
      getRepository: jest.fn((entity: any) => (entity.name === 'OrderPayment' ? paymentRepo : orderRepo)),
    };
    client = { isConfigured: jest.fn(() => true), createPayment: jest.fn() };
    signature = { verify: jest.fn(async () => true), prepare: jest.fn(async () => undefined) };
    ordersService = { getOrder: jest.fn(async () => order), sendOrderPlacedNotifications: jest.fn(async () => undefined) };
    productsService = {
      checkProductsStocks: jest.fn(async () => true),
      updateProductsStocks: jest.fn(async () => undefined),
    };
    service = new WipayService(
      config,
      transactions,
      dataSource,
      client,
      signature,
      ordersService,
      productsService,
      new PaymentHealthService(),
      { getMethod: jest.fn(), isAvailableOnWebNow: jest.fn().mockResolvedValue(true) } as any,
      { notifyUsersByRole: jest.fn().mockResolvedValue([]) } as any,
    );
  });

  const callback = (payload: any) => Buffer.from(JSON.stringify(payload));
  const accepted = {
    id: 'f3c6ff4c-3f05-4ce6-a253-28b871d682ab',
    amount: '4250.50',
    currency: 'aoa',
    status: 'accepted',
    status_reason: '2000',
    reference_id: 'ENC-42-ABCD',
    processor: 'gpo',
  };

  describe('helpers', () => {
    it('calcula o valor no servidor (itens + entrega) com 2 casas', () => {
      expect(service.orderAmount(order)).toBe('4250.50');
    });

    it('normaliza o telemóvel para 9 dígitos', () => {
      expect(service.normalizeCustomer('+244 923 000 000', 1)).toBe('923000000');
      expect(service.normalizeCustomer('923-000-000', 1)).toBe('923000000');
      expect(service.normalizeCustomer('12345', 9)).toBe('ENC9');
    });

    it('reconhece o método de pagamento sem distinguir maiúsculas', () => {
      expect(service.isWipayOrder(order)).toBe(true);
      expect(service.isWipayOrder(makeOrder({ payment: { method: { name: 'CASH' } } }))).toBe(false);
    });
  });

  describe('startCheckout', () => {
    it('não revela encomendas com email diferente', async () => {
      await expect(service.startCheckout(42, 'outro@exemplo.ao')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('cria a transação, envia valor/telemóvel calculados e devolve o link', async () => {
      client.createPayment.mockResolvedValue({ ok: true, checkoutUrl: 'https://hosted.wipay.ao/?id=1&nonce=2' });
      const res = await service.startCheckout(42, ' cliente@exemplo.ao ');

      expect(res.checkoutUrl).toBe('https://hosted.wipay.ao/?id=1&nonce=2');
      const sent = client.createPayment.mock.calls[0][0];
      expect(sent).toMatchObject({ amount: '4250.50', currency: 'aoa', customer: '923000000' });
      expect(sent.reference_id).toMatch(/^ENC-42-[0-9A-F]{8}$/);
      expect(sent.success_url).toBe(`https://staging.example/pagamento?token=${res.token}`);
      expect(sent.failure_url).toBe(`https://staging.example/pagamento?token=${res.token}&result=failure`);
      expect(transactions.update).toHaveBeenCalledWith(1, expect.objectContaining({ status: TxStatus.Pending }));
      expect(paymentRepo.update).toHaveBeenCalledWith(7, { paymentStatus: 'awaiting_payment' });
    });

    it('reaproveita um checkout aberto há poucos minutos', async () => {
      transactions.find.mockResolvedValue([makeTx({ checkoutUrl: 'https://hosted.wipay.ao/?id=old' })]);
      const res = await service.startCheckout(42, 'cliente@exemplo.ao');
      expect(res.checkoutUrl).toBe('https://hosted.wipay.ao/?id=old');
      expect(client.createPayment).not.toHaveBeenCalled();
    });

    it('recusa encomendas já pagas, fora da janela ou de outro método', async () => {
      transactions.find.mockResolvedValue([makeTx({ status: TxStatus.Accepted })]);
      await expect(service.startCheckout(42, 'cliente@exemplo.ao')).rejects.toBeInstanceOf(ConflictException);

      order = makeOrder({ created: new Date(Date.now() - 31 * 60_000) });
      await expect(service.startCheckout(42, 'cliente@exemplo.ao')).rejects.toBeInstanceOf(ConflictException);

      order = makeOrder({ payment: { id: 7, method: { name: 'CASH' } } });
      await expect(service.startCheckout(42, 'cliente@exemplo.ao')).rejects.toBeInstanceOf(ConflictException);
    });

    it('marca a tentativa com erro quando a WiPay recusa', async () => {
      client.createPayment.mockResolvedValue({ ok: false, status: 400, code: 'WZ_4000', message: 'amount: AMOUNT_IS_REQUIRED' });
      await expect(service.startCheckout(42, 'cliente@exemplo.ao')).rejects.toThrow();
      expect(transactions.update).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ status: TxStatus.Error, requestError: 'WZ_4000: amount: AMOUNT_IS_REQUIRED' }),
      );
    });
  });

  describe('handleCallback', () => {
    it('recusa assinatura inválida sem tocar na BD', async () => {
      signature.verify.mockResolvedValue(false);
      await expect(service.handleCallback(callback(accepted), 'bad')).resolves.toBe('invalid-signature');
      expect(transactions.findOne).not.toHaveBeenCalled();
    });

    it('ignora referências desconhecidas (responde 2xx para a WiPay parar)', async () => {
      transactions.findOne.mockResolvedValue(null);
      await expect(service.handleCallback(callback(accepted), 'sig')).resolves.toBe('ignored');
    });

    it('pago: encomenda passa a open (em curso) + paid e envia as notificações uma só vez', async () => {
      const builders: any[] = [];
      dataSource.createQueryBuilder = jest.fn(() => {
        const b = updateBuilder(affected);
        builders.push(b);
        return b;
      });
      await expect(service.handleCallback(callback(accepted), 'sig')).resolves.toBe('processed');
      const orderUpdate = builders.find((b) => b.update.mock.calls[0]?.[0]?.name === 'Order');
      expect(orderUpdate.set).toHaveBeenCalledWith({ status: OrderStatus.Open });
      expect(paymentRepo.update).toHaveBeenCalledWith(7, { paymentStatus: 'paid' });
      await new Promise((r) => setImmediate(r));
      expect(ordersService.sendOrderPlacedNotifications).toHaveBeenCalledTimes(1);
    });

    it('é idempotente: um retry do mesmo callback não reprocessa', async () => {
      affected.push(0);
      await expect(service.handleCallback(callback(accepted), 'sig')).resolves.toBe('duplicate');
      expect(paymentRepo.update).not.toHaveBeenCalled();
    });

    it('rejeitado: a encomenda continua pendente para nova tentativa', async () => {
      await service.handleCallback(callback({ ...accepted, status: 'rejected', status_reason: '3002' }), 'sig');
      expect(paymentRepo.update).toHaveBeenCalledWith(7, { paymentStatus: 'failed' });
      expect(productsService.updateProductsStocks).not.toHaveBeenCalled();
    });

    it('valor diferente: não confirma e marca para revisão', async () => {
      await service.handleCallback(callback({ ...accepted, amount: '10.00' }), 'sig');
      expect(transactions.update).toHaveBeenCalledWith(1, expect.objectContaining({ needsReview: true }));
      expect(paymentRepo.update).not.toHaveBeenCalled();
    });

    it('pagamento duplicado: marca para reembolso', async () => {
      countQb.getCount.mockResolvedValue(1);
      await service.handleCallback(callback(accepted), 'sig');
      expect(transactions.update).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ needsReview: true, reviewReason: expect.stringContaining('duplicado') }),
      );
    });

    it('pago depois de cancelada: reativa e volta a retirar o stock', async () => {
      order = makeOrder({ status: OrderStatus.Cancelled });
      await service.handleCallback(callback(accepted), 'sig');
      expect(productsService.updateProductsStocks).toHaveBeenCalledWith('subtract', order.items);
      expect(paymentRepo.update).toHaveBeenCalledWith(7, { paymentStatus: 'paid' });
    });

    it('pago depois de cancelada e sem stock: fica para reembolso', async () => {
      order = makeOrder({ status: OrderStatus.Cancelled });
      productsService.checkProductsStocks.mockResolvedValue(false);
      await service.handleCallback(callback(accepted), 'sig');
      expect(transactions.update).toHaveBeenCalledWith(1, expect.objectContaining({ needsReview: true }));
      expect(productsService.updateProductsStocks).not.toHaveBeenCalled();
    });
  });

  describe('getStatus', () => {
    it('permite nova tentativa depois de rejeitado, dentro da janela', async () => {
      transactions.findOne.mockResolvedValue(makeTx({ status: TxStatus.Rejected, statusReason: '3002' }));
      const view = await service.getStatus('6f1b6d2c-1111-4c4c-9c9c-123456789abc');
      expect(view.canRetry).toBe(true);
      expect(view.message).toBe('Pagamento rejeitado no telemóvel.');
    });

    it('não permite nova tentativa enquanto a anterior está em curso', async () => {
      const view = await service.getStatus('6f1b6d2c-1111-4c4c-9c9c-123456789abc');
      expect(view.canRetry).toBe(false);
    });

    it('token inválido → 404', async () => {
      await expect(service.getStatus('nao-e-uuid')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('cancelUnpaidOrders', () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
    beforeEach(() => {
      const candidatesQb: any = {};
      ['innerJoin', 'where', 'andWhere', 'select'].forEach((m) => (candidatesQb[m] = jest.fn(() => candidatesQb)));
      candidatesQb.getMany = jest.fn(async () => [{ id: 42 }]);
      orderRepo.createQueryBuilder = jest.fn(() => candidatesQb);
    });

    it('30 min sem pagamento (sem tentativa ou rejeitada): cancela e devolve o stock', async () => {
      order = makeOrder({ created: minutesAgo(31) });
      transactions.find.mockResolvedValue([makeTx({ status: TxStatus.Rejected, callbackCount: 1 })]);
      await expect(service.cancelUnpaidOrders()).resolves.toBe(1);
      expect(productsService.updateProductsStocks).toHaveBeenCalledWith('add', order.items);
      expect(paymentRepo.update).toHaveBeenCalledWith(7, { paymentStatus: 'expired' });
    });

    it('tentativa sem resposta da WiPay (ex.: referência): espera até 2 h', async () => {
      order = makeOrder({ created: minutesAgo(40) });
      transactions.find.mockResolvedValue([makeTx({ status: TxStatus.Expired, callbackCount: 0 })]);
      await expect(service.cancelUnpaidOrders()).resolves.toBe(0);

      order = makeOrder({ created: minutesAgo(121) });
      await expect(service.cancelUnpaidOrders()).resolves.toBe(1);
    });

    it('não cancela se estiver paga ou com tentativa em curso', async () => {
      order = makeOrder({ created: minutesAgo(200) });
      transactions.find.mockResolvedValue([makeTx({ status: TxStatus.Accepted, callbackCount: 1 })]);
      await expect(service.cancelUnpaidOrders()).resolves.toBe(0);
      transactions.find.mockResolvedValue([makeTx({ status: TxStatus.Pending, callbackCount: 0 })]);
      await expect(service.cancelUnpaidOrders()).resolves.toBe(0);
      expect(productsService.updateProductsStocks).not.toHaveBeenCalled();
    });
  });

  describe('paymentDeadline', () => {
    it('30 min por defeito, 2 h com tentativa sem resposta', () => {
      const created = new Date('2026-12-06T10:00:00Z');
      const o = makeOrder({ created });
      expect(service.paymentDeadline(o, []).toISOString()).toBe('2026-12-06T10:30:00.000Z');
      expect(service.paymentDeadline(o, [makeTx({ status: TxStatus.Rejected, callbackCount: 1 })]).toISOString()).toBe('2026-12-06T10:30:00.000Z');
      expect(service.paymentDeadline(o, [makeTx({ status: TxStatus.Expired, callbackCount: 0 })]).toISOString()).toBe('2026-12-06T12:00:00.000Z');
    });
  });
});
