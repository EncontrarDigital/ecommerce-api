import { UnprocessableEntityException } from '@nestjs/common';
import { normalizeAngolanPhone, OrderImportService, parseRefId } from './order-import.service';
import { OrderStatus } from '../orders/models/order-status.enum';

const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

function row(over: Record<string, any> = {}) {
  return {
    row: 2,
    ref: 'FB-001',
    channel: 'Facebook',
    name: 'Cliente QA',
    phone: '923 000 000',
    zone: '#81 · Samba › Zamba 2',
    address: 'Rua 1, casa 2',
    product: '#121 · Sal fino',
    quantity: '2',
    payment: 'CASH',
    ...over,
  };
}

describe('OrderImportService', () => {
  let service: OrderImportService;
  let addresses: any;
  let orders: any;
  let ordersService: any;
  let products: Record<number, any>;

  beforeEach(() => {
    products = {
      121: { id: 121, name: 'Sal fino', price: 110, stock: 5, minimumOrderQuantity: 1 },
      107: { id: 107, name: 'Caldo', price: 200, hasActivePromotion: true, promotionalPrice: 150, stock: 50 },
    };
    addresses = {
      find: jest.fn(async () => [
        { id: 80, name: 'Samba', price: 2800, visible: true },
        { id: 81, name: 'Zamba 2 ', price: 2800, visible: true, parentAddress: { name: 'Samba' } },
      ]),
    };
    orders = { query: jest.fn(async () => []) };
    ordersService = { createOrder: jest.fn(async () => ({ id: 900, order_number: 'Enc2026/000900', status: OrderStatus.Pending })) };
    const productsService: any = { getProduct: jest.fn(async (id: number) => { if (!products[id]) throw new Error('nf'); return products[id]; }) };
    const paymentMethodsService: any = { getMethods: jest.fn(async () => [{ id: 1, name: 'CASH' }, { id: 4, name: 'TPA' }, { id: 5, name: 'wipay' }]) };
    service = new OrderImportService(addresses, orders, ordersService, productsService, paymentMethodsService);
  });

  it('helpers: telefone e id das listas', () => {
    expect(normalizeAngolanPhone('923 000 000')).toBe('+244923000000');
    expect(normalizeAngolanPhone('+244 923-000-000')).toBe('+244923000000');
    expect(normalizeAngolanPhone('123')).toBeNull();
    expect(parseRefId('#81 · Samba › Zamba 2')).toBe(81);
    expect(parseRefId('121')).toBe(121);
    expect(parseRefId('Sal')).toBeNull();
  });

  it('agrupa linhas pela Ref. e calcula totais com preço do catálogo (promoção) + entrega da zona', async () => {
    const p = await service.preview([row(), row({ row: 3, product: '#107 · Caldo', quantity: '3' })]);
    expect(p.orders).toHaveLength(1);
    const o = p.orders[0];
    expect(o.zone).toEqual({ id: 81, label: 'Samba › Zamba 2', price: 2800 });
    expect(o.items.map((i) => i.unitPrice)).toEqual([110, 150]);
    expect(o.itemsTotal).toBe(670);
    expect(o.deliveryPrice).toBe(2800);
    expect(o.total).toBe(3470);
    expect(p.summary).toMatchObject({ orders: 1, valid: 1, invalid: 0, total: 3470 });
  });

  it('email é opcional; telefone, zona, pagamento e produto são validados', async () => {
    const p = await service.preview([
      row({ email: '' }),
      row({ row: 3, ref: 'FB-002', phone: '12', zone: 'Lugar X', payment: 'wipay', product: '#999', quantity: '0' }),
    ]);
    expect(p.orders[0].errors).toEqual([]);
    const bad = p.orders[1];
    expect(bad.errors.join(' | ')).toMatch(/Telefone inválido/);
    expect(bad.errors.join(' | ')).toMatch(/Zona desconhecida/);
    expect(bad.errors.join(' | ')).toMatch(/Pagamento desconhecido/); // pagamento online não se importa
    expect(bad.items[0].errors.join(' | ')).toMatch(/Quantidade inválida/);
    expect(bad.items[0].errors.join(' | ')).toMatch(/#999 não existe/);
    expect(p.summary).toMatchObject({ valid: 1, invalid: 1 });
  });

  it('stock conta as quantidades de todas as encomendas do ficheiro', async () => {
    const p = await service.preview([row({ quantity: '3' }), row({ row: 3, ref: 'FB-002', quantity: '3' })]);
    expect(p.orders.every((o) => o.items[0].errors.some((e) => /Stock insuficiente/.test(e)))).toBe(true);
  });

  it('linhas da mesma Ref. com cliente diferente dão erro', async () => {
    const p = await service.preview([row(), row({ row: 3, phone: '924 111 111' })]);
    expect(p.orders[0].errors.join()).toMatch(/Linha 3: telefone diferente/);
  });

  it('entrega agendada exige data futura e hora', async () => {
    const ok = await service.preview([row({ delivery: 'agendada', date: tomorrow, time: '14:30' })]);
    expect(ok.orders[0].errors).toEqual([]);
    expect(ok.orders[0].delivery).toEqual({ option: 'scheduled', date: tomorrow, time: '14:30' });
    const bad = await service.preview([row({ delivery: 'agendada', date: '2020-01-01', time: '25:00' })]);
    expect(bad.orders[0].errors.join()).toMatch(/já passou/);
    expect(bad.orders[0].errors.join()).toMatch(/hora/);
  });

  it('Ref. + Canal já importados antes dão erro', async () => {
    orders.query.mockResolvedValue([{ ref: 'FB-001', channel: 'facebook', order_number: 'Enc2026/000777' }]);
    const p = await service.preview([row()]);
    expect(p.orders[0].errors.join()).toMatch(/Já importada antes \(encomenda Enc2026\/000777\)/);
  });

  it('import: recusa ficheiro com erros', async () => {
    await expect(service.import([row({ phone: 'x' })])).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(ordersService.createOrder).not.toHaveBeenCalled();
  });

  it('import: cria com origem marketplace, zona, sem email e reporta stock falhado', async () => {
    ordersService.createOrder
      .mockResolvedValueOnce({ id: 1, order_number: 'A', status: OrderStatus.Pending })
      .mockResolvedValueOnce({ id: 2, order_number: 'B', status: OrderStatus.Failed });
    const res = await service.import([row({ quantity: '1' }), row({ row: 3, ref: 'FB-002', quantity: '1' })], 'admin@x.ao');
    const [, dto, , , source] = ordersService.createOrder.mock.calls[0];
    expect(dto).toMatchObject({ contactEmail: '', contactPhone: '+244923000000', payment: { methodId: 1 } });
    expect(dto.delivery).toMatchObject({ addressId: 81, address: 'Rua 1, casa 2', city: 'Samba', country: 'AO', delivery_option: 'standard' });
    expect(source).toMatchObject({ source: 'marketplace', details: { channel: 'Facebook', ref: 'FB-001', importedBy: 'admin@x.ao' } });
    expect(res.created).toEqual([{ ref: 'FB-001', orderId: 1, orderNumber: 'A', total: 2910 }]);
    expect(res.failed[0]).toMatchObject({ ref: 'FB-002' });
  });
});
