import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { User } from '../users/models/user.entity';
import { UpdateMyShopDto } from './dto/update-my-shop.dto';

/** Encomendas que não contam como venda da loja */
const NOT_A_SALE = `o.status IN ('cancelled', 'failed', 'refunded')
  OR (o.status = 'pending' AND COALESCE(pay."paymentStatus", '') = 'awaiting_payment')`;

/** Estados em que a loja tem de separar os produtos */
const TO_PREPARE = ['pending', 'confirmed', 'open'];

/**
 * Estados que contam como "a receber" pela loja.
 * Decisão de negócio: por omissão só as entregues (SHOP_PAYABLE_STATUSES muda-o, separado por vírgulas).
 */
const PAYABLE = (process.env.SHOP_PAYABLE_STATUSES || 'delivered')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const LOW_STOCK = 5;

const DAYS = [0, 1, 2, 3, 4, 5, 6];

/** Área da loja (perfil sales): resumo, encomendas para preparar e dados da loja */
@Injectable()
export class ShopPortalService {
  constructor(private readonly db: DataSource) {}

  private async shopOf(user: User): Promise<any> {
    const [shop] = await this.db.query(
      `SELECT id, "shopName", nif, alvara, "contactPhone", address, status
         FROM shops WHERE "userId" = $1 ORDER BY id LIMIT 1`,
      [user.id],
    );
    if (!shop) throw new NotFoundException('A sua conta ainda não está associada a uma loja.');
    return shop;
  }

  /** Linhas (encomenda × produto da loja), sem as que não são vendas */
  private async lines(shopId: number, where: string[] = [], params: any[] = []) {
    return this.db.query(
      `SELECT o.id AS "orderId", o.order_number, o.created, o.status,
              p.id AS "productId", p.name AS "productName", p."purchasePrice",
              oi.quantity, oi.price
         FROM order_items oi
         JOIN products p ON p.id = oi."productId"
         JOIN orders o ON o.id = oi."orderId"
         LEFT JOIN order_payments pay ON pay.id = o."paymentId"
        WHERE p."shopId" = $1 AND NOT (${NOT_A_SALE})
          ${where.length ? 'AND ' + where.join(' AND ') : ''}
        ORDER BY o.created DESC`,
      [shopId, ...params],
    );
  }

  private group(rows: any[]) {
    const byOrder = new Map<number, any>();
    for (const r of rows) {
      let o = byOrder.get(r.orderId);
      if (!o) {
        o = {
          id: r.orderId,
          order_number: r.order_number || `#${r.orderId}`,
          created: r.created,
          status: r.status,
          units: 0,
          value: 0,
          items: [],
        };
        byOrder.set(r.orderId, o);
      }
      const qty = Number(r.quantity) || 0;
      const value = Number(r.purchasePrice ?? 0) * qty;
      o.units += qty;
      o.value += value;
      o.items.push({ productId: r.productId, name: r.productName, quantity: qty, value });
    }
    return [...byOrder.values()];
  }

  /** C. Resumo para o dashboard da loja */
  async summary(user: User) {
    const shop = await this.shopOf(user);
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const month = this.group(await this.lines(shop.id, ['o.created >= $2'], [monthStart]));
    const all = this.group(await this.lines(shop.id));

    const [products] = await this.db.query(
      `SELECT COUNT(*) FILTER (WHERE NOT is_deleted)::int AS total,
              COUNT(*) FILTER (WHERE NOT is_deleted AND approval_status = 'approved' AND visible)::int AS active,
              COUNT(*) FILTER (WHERE NOT is_deleted AND approval_status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE NOT is_deleted AND approval_status = 'rejected')::int AS rejected,
              COALESCE(SUM(stock) FILTER (WHERE NOT is_deleted), 0)::int AS units,
              COALESCE(SUM(stock * "purchasePrice") FILTER (WHERE NOT is_deleted), 0)::float AS "stockValue"
         FROM products WHERE "shopId" = $1`,
      [shop.id],
    );
    const lowStock = await this.db.query(
      `SELECT id, name, stock FROM products
        WHERE "shopId" = $1 AND NOT is_deleted AND stock <= $2
        ORDER BY stock ASC, name LIMIT 8`,
      [shop.id, LOW_STOCK],
    );

    return {
      shop: { id: shop.id, name: shop.shopName },
      month: {
        orders: month.length,
        units: month.reduce((a, o) => a + o.units, 0),
        value: month.reduce((a, o) => a + o.value, 0),
      },
      toReceive: all.filter((o) => PAYABLE.includes(o.status)).reduce((a, o) => a + o.value, 0),
      payableStatuses: PAYABLE,
      toPrepare: all.filter((o) => TO_PREPARE.includes(o.status)).length,
      products,
      lowStockLimit: LOW_STOCK,
      lowStock,
      recentOrders: all.slice(0, 5),
    };
  }

  /** A. Encomendas com produtos da loja (sem dados do cliente: a entrega é feita pelo Encontrar) */
  async orders(user: User, filters: { status?: string; from?: string; to?: string }) {
    const shop = await this.shopOf(user);
    const where: string[] = [];
    const params: any[] = [];
    const add = (sql: string, v: any) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length + 1}`));
    };
    if (filters.status === 'to_prepare') add('o.status = ANY(?)', TO_PREPARE);
    else if (filters.status) add('o.status = ?', filters.status);
    if (filters.from) {
      const d = new Date(filters.from);
      d.setHours(0, 0, 0, 0);
      add('o.created >= ?', d);
    }
    if (filters.to) {
      const d = new Date(filters.to);
      d.setHours(23, 59, 59, 999);
      add('o.created <= ?', d);
    }
    return this.group(await this.lines(shop.id, where, params));
  }

  /** D. Dados da loja */
  async profile(user: User) {
    const shop = await this.shopOf(user);
    const hours = await this.db.query(
      `SELECT day_of_week AS "dayOfWeek", open_time AS "openTime", close_time AS "closeTime", is_active AS "isActive"
         FROM shop_business_hours WHERE shop_id = $1 ORDER BY day_of_week`,
      [shop.id],
    );
    return {
      id: shop.id,
      shopName: shop.shopName,
      nif: shop.nif,
      alvara: shop.alvara,
      contactPhone: shop.contactPhone,
      address: shop.address,
      email: user.email,
      hours,
    };
  }

  /** D. A loja só muda o contacto, a morada e o horário (nome, NIF e alvará ficam com a equipa) */
  async updateProfile(user: User, dto: UpdateMyShopDto) {
    const shop = await this.shopOf(user);
    await this.db.transaction(async (m) => {
      if (dto.contactPhone !== undefined || dto.address !== undefined) {
        await m.query(
          `UPDATE shops SET "contactPhone" = COALESCE($2, "contactPhone"), address = COALESCE($3, address), updated = now()
            WHERE id = $1`,
          [shop.id, dto.contactPhone?.trim() || null, dto.address !== undefined ? dto.address.trim() : null],
        );
      }
      if (dto.hours) {
        const seen = new Set<number>();
        for (const h of dto.hours) {
          if (!DAYS.includes(h.dayOfWeek) || seen.has(h.dayOfWeek)) throw new BadRequestException('Dia da semana inválido ou repetido');
          if (h.isActive && h.openTime >= h.closeTime) throw new BadRequestException('A hora de fecho tem de ser depois da abertura');
          seen.add(h.dayOfWeek);
        }
        await m.query(`DELETE FROM shop_business_hours WHERE shop_id = $1`, [shop.id]);
        for (const h of dto.hours) {
          await m.query(
            `INSERT INTO shop_business_hours (shop_id, day_of_week, open_time, close_time, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, now(), now())`,
            [shop.id, h.dayOfWeek, h.openTime, h.closeTime, !!h.isActive],
          );
        }
      }
    });
    return this.profile(user);
  }
}
