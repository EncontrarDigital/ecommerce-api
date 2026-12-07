import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Address } from '../../address/models/address.entity';
import { Order } from '../orders/models/order.entity';
import { OrderStatus } from '../orders/models/order-status.enum';
import { OrdersService } from '../orders/orders.service';
import { OrderCreateDto } from '../orders/dto/order-create.dto';
import { ProductsService } from '../../catalog/products/products.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { isOnlinePaymentMethod } from '../../payments/wipay/wipay.config';
import { OrderImportRowDto } from './dto/order-import.dto';

/** Método de entrega usado pelo website (MotoTaxi); o preço vem da zona */
const DELIVERY_METHOD_ID = 1;
const SOURCE = 'marketplace';

export interface ImportZone {
  id: number;
  label: string;
  price: number;
}

export interface ImportItem {
  row: number;
  productId?: number;
  productName?: string;
  quantity?: number;
  unitPrice?: number;
  lineTotal?: number;
  errors: string[];
}

export interface ImportOrder {
  ref: string;
  channel: string;
  rows: number[];
  customer: { name: string; phone?: string; email?: string };
  zone?: ImportZone;
  address: string;
  payment?: { id: number; name: string };
  delivery: { option: 'standard' | 'scheduled'; date?: string; time?: string };
  notes?: string;
  items: ImportItem[];
  itemsTotal: number;
  deliveryPrice: number;
  total: number;
  errors: string[];
}

export interface ImportPreview {
  orders: ImportOrder[];
  summary: { orders: number; valid: number; invalid: number; total: number };
}

export interface ImportResult {
  created: { ref: string; orderId: number; orderNumber?: string; total: number }[];
  failed: { ref: string; reason: string }[];
}

const norm = (v?: string | null) => (v ?? '').toString().trim();
const money = (v: number) => Math.round(v * 100) / 100;

/** Telefone angolano → +2449XXXXXXXX (aceita 9XX XXX XXX, 2449…, +244 9…) */
export function normalizeAngolanPhone(raw?: string): string | null {
  const digits = norm(raw).replace(/\D/g, '');
  const local = digits.length === 12 && digits.startsWith('244') ? digits.slice(3) : digits;
  return /^9\d{8}$/.test(local) ? `+244${local}` : null;
}

/** "#81 · Samba › Zamba 2" → 81; "81" → 81 */
export function parseRefId(raw?: string): number | null {
  const v = norm(raw);
  const m = v.match(/^#?\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

@Injectable()
export class OrderImportService {
  private readonly logger = new Logger(OrderImportService.name);

  constructor(
    @InjectRepository(Address) private readonly addresses: Repository<Address>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly ordersService: OrdersService,
    private readonly productsService: ProductsService,
    private readonly paymentMethodsService: PaymentMethodsService,
  ) {}

  /** Listas para o template (zonas, produtos, métodos de pagamento), sempre atuais */
  async templateData() {
    const zones = await this.zones();
    const products = await this.productsService.getProducts({} as any, undefined, true);
    const methods = (await this.paymentMethodsService.getMethods()).filter((m) => !isOnlinePaymentMethod(m.name));
    return {
      zones: [...zones.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt')),
      products: products
        .filter((p: any) => p.visible !== false)
        .map((p: any) => ({
          id: p.id,
          name: p.name,
          price: Number(p.price),
          promotionalPrice: p.hasActivePromotion ? Number(p.promotionalPrice) : null,
          stock: Number(p.stock ?? 0),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt')),
      paymentMethods: methods.map((m) => m.name),
    };
  }

  async preview(rows: OrderImportRowDto[]): Promise<ImportPreview> {
    const zones = await this.zones();
    const methods = (await this.paymentMethodsService.getMethods()).filter((m) => !isOnlinePaymentMethod(m.name));
    const productCache = new Map<number, any | null>();
    const orders = new Map<string, ImportOrder>();

    for (const r of [...rows].sort((a, b) => a.row - b.row)) {
      const ref = norm(r.ref);
      const key = ref ? `${norm(r.channel).toLowerCase()}::${ref.toLowerCase()}` : `__row${r.row}`;
      let order = orders.get(key);
      if (!order) {
        order = this.newOrder(r, ref, zones, methods);
        orders.set(key, order);
      } else {
        this.checkConsistency(order, r);
      }
      order.rows.push(r.row);
      order.items.push(await this.item(r, productCache));
    }

    // Stock: soma das quantidades de cada produto em TODAS as encomendas do ficheiro
    const wanted = new Map<number, number>();
    for (const o of orders.values()) {
      for (const i of o.items) if (i.productId && i.quantity) wanted.set(i.productId, (wanted.get(i.productId) || 0) + i.quantity);
    }
    for (const o of orders.values()) {
      for (const i of o.items) {
        const p = i.productId ? productCache.get(i.productId) : null;
        if (p && i.productId && (wanted.get(i.productId) || 0) > Number(p.stock ?? 0)) {
          i.errors.push(`Stock insuficiente: ${p.stock} disponível, ${wanted.get(i.productId)} no ficheiro`);
        }
      }
    }

    await this.checkAlreadyImported([...orders.values()]);

    const list = [...orders.values()].map((o) => {
      o.itemsTotal = money(o.items.reduce((s, i) => s + (i.lineTotal || 0), 0));
      o.deliveryPrice = o.zone ? money(o.zone.price) : 0;
      o.total = money(o.itemsTotal + o.deliveryPrice);
      return o;
    });
    const isValid = (o: ImportOrder) => !o.errors.length && o.items.every((i) => !i.errors.length);
    const valid = list.filter(isValid);
    return {
      orders: list,
      summary: {
        orders: list.length,
        valid: valid.length,
        invalid: list.length - valid.length,
        total: money(valid.reduce((s, o) => s + o.total, 0)),
      },
    };
  }

  /** Só cria se o ficheiro inteiro estiver válido (o Admin remove antes as linhas com erro) */
  async import(rows: OrderImportRowDto[], importedBy?: string): Promise<ImportResult> {
    const preview = await this.preview(rows);
    if (preview.summary.invalid > 0) {
      throw new UnprocessableEntityException({ message: ['import has errors'], preview });
    }
    const result: ImportResult = { created: [], failed: [] };
    for (const o of preview.orders) {
      try {
        const dto: OrderCreateDto = {
          items: o.items.map((i) => ({ productId: i.productId as number, quantity: i.quantity as number })),
          fullName: o.customer.name,
          contactEmail: o.customer.email || '',
          contactPhone: o.customer.phone as string,
          message: [`[${o.channel} · ${o.ref}]`, o.notes].filter(Boolean).join(' '),
          delivery: {
            methodId: DELIVERY_METHOD_ID,
            address: o.address,
            city: o.zone?.label.split(' › ')[0] || 'Luanda',
            country: 'AO',
            postalCode: '0000',
            addressId: o.zone?.id,
            delivery_option: o.delivery.option,
            scheduled_date: o.delivery.date || null,
            scheduled_time: o.delivery.time || null,
          } as any,
          payment: { methodId: o.payment?.id as number },
        } as OrderCreateDto;

        const saved = await this.ordersService.createOrder(null, dto, false, undefined, {
          source: SOURCE,
          details: { channel: o.channel, ref: o.ref, importedBy: importedBy || null, importedAt: new Date().toISOString() },
        });
        if (saved.status === OrderStatus.Failed) {
          result.failed.push({ ref: o.ref, reason: `Stock insuficiente no momento da criação (encomenda ${saved.order_number} ficou failed)` });
          continue;
        }
        result.created.push({ ref: o.ref, orderId: saved.id, orderNumber: saved.order_number, total: o.total });
      } catch (error) {
        this.logger.error(`Importação ${o.channel}/${o.ref} falhou: ${(error as Error).message}`);
        result.failed.push({ ref: o.ref, reason: (error as Error).message });
      }
    }
    return result;
  }

  // ------------------------------------------------------------------ helpers

  private newOrder(r: OrderImportRowDto, ref: string, zones: Map<number, ImportZone>, methods: { id: number; name: string }[]): ImportOrder {
    const errors: string[] = [];
    const channel = norm(r.channel);
    const name = norm(r.name);
    const email = norm(r.email);
    const phone = normalizeAngolanPhone(r.phone);
    if (!ref) errors.push('Falta a Ref. pedido');
    if (!channel) errors.push('Falta o Canal');
    if (!name) errors.push('Falta o nome do cliente');
    if (!phone) errors.push(`Telefone inválido: "${norm(r.phone)}" (9 dígitos, começa por 9)`);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`Email inválido: "${email}"`);

    const zoneId = parseRefId(r.zone);
    const zone = zoneId ? zones.get(zoneId) : undefined;
    if (!zone) errors.push(norm(r.zone) ? `Zona desconhecida: "${norm(r.zone)}"` : 'Falta a Zona');
    const address = norm(r.address);
    if (!address) errors.push('Falta a Morada');

    const pay = norm(r.payment).toLowerCase();
    const payment = methods.find((m) => m.name.toLowerCase() === pay);
    if (!payment) errors.push(pay ? `Pagamento desconhecido: "${norm(r.payment)}"` : 'Falta o Pagamento');

    const delivery = this.delivery(r, errors);
    return {
      ref: ref || `linha ${r.row}`,
      channel,
      rows: [],
      customer: { name, phone: phone || norm(r.phone), email: email || undefined },
      zone,
      address,
      payment: payment ? { id: payment.id, name: payment.name } : undefined,
      delivery,
      notes: norm(r.notes) || undefined,
      items: [],
      itemsTotal: 0,
      deliveryPrice: 0,
      total: 0,
      errors,
    };
  }

  private delivery(r: OrderImportRowDto, errors: string[]): ImportOrder['delivery'] {
    const kind = norm(r.delivery).toLowerCase();
    if (!kind || kind === 'normal') return { option: 'standard' };
    if (kind !== 'agendada') {
      errors.push(`Entrega deve ser "normal" ou "agendada" (está "${norm(r.delivery)}")`);
      return { option: 'standard' };
    }
    const date = norm(r.date);
    const time = norm(r.time);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) errors.push('Entrega agendada: data em falta ou inválida (AAAA-MM-DD)');
    else if (date < new Date().toISOString().slice(0, 10)) errors.push(`Entrega agendada: a data ${date} já passou`);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) errors.push('Entrega agendada: hora em falta ou inválida (HH:MM)');
    return { option: 'scheduled', date, time };
  }

  /** Linhas da mesma encomenda têm de ter os mesmos dados de cliente/entrega */
  private checkConsistency(o: ImportOrder, r: OrderImportRowDto) {
    const diffs: string[] = [];
    if (norm(r.name) && norm(r.name) !== o.customer.name) diffs.push('nome');
    if (norm(r.phone) && normalizeAngolanPhone(r.phone) !== o.customer.phone) diffs.push('telefone');
    if (norm(r.zone) && parseRefId(r.zone) !== o.zone?.id) diffs.push('zona');
    if (norm(r.address) && norm(r.address) !== o.address) diffs.push('morada');
    if (norm(r.payment) && norm(r.payment).toLowerCase() !== o.payment?.name.toLowerCase()) diffs.push('pagamento');
    if (diffs.length) {
      o.errors.push(`Linha ${r.row}: ${diffs.join(', ')} diferente das outras linhas da Ref. ${o.ref}`);
    }
  }

  private async item(r: OrderImportRowDto, cache: Map<number, any | null>): Promise<ImportItem> {
    const errors: string[] = [];
    const productId = parseRefId(r.product);
    const quantity = Number(norm(r.quantity).replace(',', '.'));
    if (!Number.isInteger(quantity) || quantity < 1) errors.push(`Quantidade inválida: "${norm(r.quantity)}"`);
    if (!productId) {
      errors.push(norm(r.product) ? `Produto desconhecido: "${norm(r.product)}"` : 'Falta o Produto');
      return { row: r.row, errors };
    }
    if (!cache.has(productId)) {
      cache.set(productId, await this.productsService.getProduct(productId).catch(() => null));
    }
    const p = cache.get(productId);
    if (!p) {
      errors.push(`Produto #${productId} não existe ou não está visível`);
      return { row: r.row, productId, errors };
    }
    // Preço do catálogo, com promoção ativa (igual ao website e ao que a encomenda grava)
    const unitPrice = Number(p.hasActivePromotion && typeof p.promotionalPrice === 'number' ? p.promotionalPrice : p.price);
    if (Number.isInteger(quantity) && quantity < (p.minimumOrderQuantity || 1)) {
      errors.push(`Quantidade mínima de "${p.name}" é ${p.minimumOrderQuantity}`);
    }
    return {
      row: r.row,
      productId,
      productName: p.name,
      quantity: Number.isInteger(quantity) ? quantity : undefined,
      unitPrice,
      lineTotal: Number.isInteger(quantity) ? money(unitPrice * quantity) : undefined,
      errors,
    };
  }

  /** Mesma Ref. + Canal já importada antes → erro (evita duplicar encomendas ao reimportar o ficheiro) */
  private async checkAlreadyImported(orders: ImportOrder[]) {
    const withRef = orders.filter((o) => o.channel && !o.ref.startsWith('linha '));
    if (!withRef.length) return;
    const existing: { ref: string; channel: string; order_number: string }[] = await this.orders.query(
      `SELECT source_details::jsonb->>'ref' AS ref, source_details::jsonb->>'channel' AS channel, order_number
         FROM orders
        WHERE source = $1 AND source_details IS NOT NULL
          AND source_details::jsonb->>'ref' = ANY($2)`,
      [SOURCE, withRef.map((o) => o.ref)],
    );
    for (const o of withRef) {
      const dup = existing.find((e) => e.ref === o.ref && (e.channel || '').toLowerCase() === o.channel.toLowerCase());
      if (dup) o.errors.push(`Já importada antes (encomenda ${dup.order_number})`);
    }
  }

  private async zones(): Promise<Map<number, ImportZone>> {
    const all = await this.addresses.find({ relations: ['parentAddress'] });
    const map = new Map<number, ImportZone>();
    for (const a of all) {
      if ((a as any).visible === false) continue;
      const label = a.parentAddress ? `${a.parentAddress.name.trim()} › ${a.name.trim()}` : a.name.trim();
      map.set(a.id, { id: a.id, label, price: Number(a.price ?? 0) });
    }
    return map;
  }
}
