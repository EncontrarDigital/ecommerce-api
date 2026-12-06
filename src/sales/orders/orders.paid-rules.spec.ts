import { assertPaidOrderChange, salesWhere } from './orders.service';
import { OrderStatus } from './models/order-status.enum';

const paid: any = { payment: { paymentStatus: 'paid', method: { id: 5 } } };
const cash: any = { payment: { paymentStatus: 'pending', method: { id: 1 } } };

describe('regras de encomendas pagas online', () => {
  it('não deixa cancelar, falhar ou voltar a pendente', () => {
    for (const status of [OrderStatus.Cancelled, OrderStatus.Failed, OrderStatus.Pending]) {
      expect(() => assertPaidOrderChange(paid, { status } as any)).toThrow(/refunded/);
    }
  });

  it('deixa seguir o andamento normal e o reembolso', () => {
    for (const status of [OrderStatus.Open, OrderStatus.Delivered, OrderStatus.Confirmed, OrderStatus.Refunded]) {
      expect(() => assertPaidOrderChange(paid, { status } as any)).not.toThrow();
    }
  });

  it('não deixa mudar itens nem o pagamento', () => {
    expect(() => assertPaidOrderChange(paid, { items: [] } as any)).toThrow(/itens/);
    expect(() => assertPaidOrderChange(paid, { payment: { methodId: 1 } } as any)).toThrow(/pagamento/);
    expect(() => assertPaidOrderChange(paid, { payment: { methodId: 5, paymentStatus: 'pending' } } as any)).toThrow();
  });

  it('não afeta encomendas CASH/TPA', () => {
    expect(() => assertPaidOrderChange(cash, { status: OrderStatus.Cancelled, items: [] } as any)).not.toThrow();
  });

  it('venda = confirmed, ou open/delivered pago online', () => {
    const where = salesWhere({ updated: 'X' }) as any[];
    expect(where[0]).toEqual({ updated: 'X', status: OrderStatus.Confirmed });
    expect(where[1].payment).toEqual({ paymentStatus: 'paid' });
    expect(where[1].status._value).toEqual([OrderStatus.Open, OrderStatus.Delivered]);
  });
});
