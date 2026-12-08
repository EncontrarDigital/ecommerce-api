import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { CashoutsService } from './cashouts.service';
import { CashoutKind, CashoutStatus } from '../models/wipay-cashout.entity';
import { PaymentTransactionStatus } from '../models/payment-transaction.entity';
import { WipayConfig } from '../wipay/wipay.config';

const config: WipayConfig = {
  enabled: true,
  apiUrl: 'https://api.wipay.ao',
  clientId: 'wp_test',
  clientSecret: 'WPS_test',
  callbackUrl: 'https://staging-api.example/webhooks/wipay',
  cashoutCallbackUrl: 'https://staging-api.example/webhooks/wipay/cashouts',
  companyIban: 'AO06 0000 0000 0000 0000 0000 1',
  companyAccountName: 'Encontrar QA',
  cashoutDailyLimit: 4_000_000,
  paymentMethodName: 'wipay',
  paymentWindowMinutes: 30,
  unansweredWindowMinutes: 120,
  attemptTtlMinutes: 15,
  currency: 'aoa',
};

function setup(opts: { usedToday?: number; refundRows?: any[]; tx?: any; cashout?: any; affected?: number; wipay?: any } = {}) {
  const saved: any[] = [];
  const qb: any = {
    select: () => qb, addSelect: () => qb, where: () => qb, andWhere: () => qb, groupBy: () => qb,
    getRawMany: async () => opts.refundRows || [],
    update: () => qb, set: jest.fn(() => qb), callListeners: () => qb,
    execute: async () => ({ affected: opts.affected ?? 1 }),
  };
  const manager: any = {
    query: jest.fn(async (sql: string) => (sql.includes('SUM') ? [{ total: String(opts.usedToday || 0) }] : [])),
    findOne: jest.fn(async () => opts.tx),
    create: (_e: any, data: any) => ({ ...data }),
    save: jest.fn(async (row: any) => { const r = { id: 1, ...row }; saved.push(r); return r; }),
    createQueryBuilder: () => qb,
  };
  const cashouts: any = {
    manager,
    findOne: jest.fn(async () => opts.cashout ?? { id: 1, ...saved[0] }),
    update: jest.fn(async () => ({})),
    increment: jest.fn(async () => ({})),
    count: jest.fn(async () => 0),
  };
  const transactions: any = { findOne: jest.fn(async () => opts.tx), update: jest.fn(async () => ({})) };
  const dataSource: any = { transaction: (fn: any) => fn(manager), createQueryBuilder: () => qb };
  const client: any = {
    isConfigured: () => true,
    createCashout: jest.fn(async () => opts.wipay ?? { ok: true, id: 'wp-1', status: 'requested' }),
  };
  const signature: any = { prepare: jest.fn(async () => undefined), verify: jest.fn(async () => true) };
  const service = new CashoutsService(config, cashouts, transactions, dataSource, client, signature);
  return { service, saved, cashouts, transactions, client, signature, qb };
}

/** As exceções do Nest guardam a lista de mensagens em getResponse().message */
async function rejectsWith(promise: Promise<unknown>, pattern: RegExp) {
  const err: any = await promise.then(() => null, (e) => e);
  expect(err).toBeTruthy();
  const text = [err.message, ...([] as string[]).concat(err.getResponse?.()?.message || [])].join(' ');
  expect(text).toMatch(pattern);
}

const acceptedTx = { id: 9, orderId: 42, type: 'payment', status: PaymentTransactionStatus.Accepted, amount: '10000.00', referenceId: 'ENC-42-AB', needsReview: true };

describe('CashoutsService', () => {
  it('levantamento vai sempre para o IBAN da empresa', async () => {
    const { service, saved, client, signature } = setup();
    await service.createWithdrawal('15000.00', 'QA', { email: 'admin@qa' });
    expect(saved[0]).toMatchObject({ kind: CashoutKind.Withdrawal, iban: 'AO06000000000000000000001', amount: '15000.00', requestedBy: 'admin@qa' });
    expect(signature.prepare).toHaveBeenCalled();
    expect(client.createCashout).toHaveBeenCalledWith(expect.objectContaining({
      amount: '15000.00',
      iban: 'AO06000000000000000000001',
      callback_url: 'https://staging-api.example/webhooks/wipay/cashouts',
      reference_id: expect.stringMatching(/^ENC-LV-\d{8}-[0-9A-F]{8}$/),
    }));
  });

  it('recusa valores inválidos', async () => {
    const { service } = setup();
    for (const v of ['0', '-1', 'abc', '10.123']) {
      await expect(service.createWithdrawal(v, undefined, null)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('respeita o limite diário (dia de Luanda)', async () => {
    const { service, client } = setup({ usedToday: 3_990_000 });
    await rejectsWith(service.createWithdrawal('20000', undefined, null), /daily cashout limit/);
    expect(client.createCashout).not.toHaveBeenCalled();
  });

  it('reembolso não passa do valor pago menos reembolsos feitos/em curso', async () => {
    const { service, client } = setup({
      tx: acceptedTx,
      refundRows: [{ status: CashoutStatus.Accepted, total: '6000' }, { status: CashoutStatus.Requested, total: '3000' }],
    });
    const input = { paymentTransactionId: 9, amount: '1500', iban: 'AO06000000000000000000001', beneficiaryName: 'Cliente QA' };
    await rejectsWith(service.createRefund(input, null), /refundable amount \(1000.00/);
    expect(client.createCashout).not.toHaveBeenCalled();
  });

  it('reembolso só de pagamentos aceites e com IBAN válido', async () => {
    const { service } = setup({ tx: { ...acceptedTx, status: PaymentTransactionStatus.Rejected } });
    const input = { paymentTransactionId: 9, amount: '100', iban: 'AO06000000000000000000001', beneficiaryName: 'Cliente QA' };
    await rejectsWith(service.createRefund(input, null), /only accepted/);
    await rejectsWith(service.createRefund({ ...input, iban: 'AO06000000000000000000002' }, null), /invalid IBAN/);
  });

  it('reembolso válido fica ligado ao pagamento e à encomenda', async () => {
    const { service, saved } = setup({ tx: acceptedTx });
    await service.createRefund({ paymentTransactionId: 9, amount: '10000', iban: 'ao06 0000 0000 0000 0000 0000 1', beneficiaryName: 'Cliente QA' }, null);
    expect(saved[0]).toMatchObject({ kind: CashoutKind.Refund, paymentTransactionId: 9, orderId: 42, amount: '10000.00' });
    expect(saved[0].referenceId).toMatch(/^ENC-RF-/);
  });

  it('erro 4xx da WiPay marca "error"; timeout marca "unknown"', async () => {
    let s = setup({ wipay: { ok: false, unknown: false, status: 403, code: '403', message: 'CASHOUT_DAILY_LIMIT_EXCEEDED', remaining: '0' } });
    await s.service.createWithdrawal('100', undefined, null);
    expect(s.cashouts.update).toHaveBeenCalledWith(
      { id: 1, status: CashoutStatus.Requested },
      expect.objectContaining({ status: CashoutStatus.Error, requestError: expect.stringContaining('restante hoje: 0 AOA') }),
    );
    s = setup({ wipay: { ok: false, unknown: true, status: 0, code: 'NETWORK', message: 'WiPay: timeout' } });
    await s.service.createWithdrawal('100', undefined, null);
    expect(s.cashouts.update).toHaveBeenCalledWith({ id: 1, status: CashoutStatus.Requested }, expect.objectContaining({ status: CashoutStatus.Unknown }));
  });

  it('desligado sem callback https', async () => {
    const { service } = setup();
    (service as any).config = { ...config, cashoutCallbackUrl: undefined };
    await expect(service.createWithdrawal('100', undefined, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  describe('callback', () => {
    const body = (o: any) => Buffer.from(JSON.stringify(o));

    it('assinatura inválida', async () => {
      const { service, signature } = setup();
      signature.verify.mockResolvedValue(false);
      expect(await service.handleCallback(body({}), 'x')).toBe('invalid-signature');
    });

    it('aplica o estado final uma só vez', async () => {
      const cashout = { id: 1, referenceId: 'ENC-LV-1', kind: CashoutKind.Withdrawal, amount: '100.00', status: CashoutStatus.Requested };
      const { service, qb } = setup({ cashout });
      const payload = { id: 'wp-1', reference_id: 'ENC-LV-1', amount: '100.00', status: 'rejected', status_reason: '3000', status_datetime: '2026-12-08T10:00:00Z' };
      expect(await service.handleCallback(body(payload), 'sig')).toBe('processed');
      expect(qb.set).toHaveBeenCalledWith(expect.objectContaining({ status: CashoutStatus.Rejected, statusReason: '3000' }));
      const dup = setup({ cashout, affected: 0 });
      expect(await dup.service.handleCallback(body(payload), 'sig')).toBe('duplicate');
    });

    it('reembolso total aceite fecha o alerta do pagamento', async () => {
      const cashout = { id: 1, referenceId: 'ENC-RF-1', kind: CashoutKind.Refund, amount: '10000.00', paymentTransactionId: 9, status: CashoutStatus.Requested };
      const { service, transactions } = setup({ cashout, tx: acceptedTx, refundRows: [{ status: CashoutStatus.Accepted, total: '10000' }] });
      await service.handleCallback(body({ id: 'wp-2', reference_id: 'ENC-RF-1', amount: '10000.00', status: 'accepted', status_reason: '2000' }), 'sig');
      expect(transactions.update).toHaveBeenCalledWith({ id: 9, needsReview: true }, expect.objectContaining({ needsReview: false, resolvedBy: 'WiPay (reembolso)' }));
    });

    it('ignora referências desconhecidas', async () => {
      const { service, cashouts } = setup();
      cashouts.findOne.mockResolvedValue(null);
      expect(await service.handleCallback(body({ reference_id: 'X', status: 'accepted' }), 'sig')).toBe('ignored');
    });
  });
});
