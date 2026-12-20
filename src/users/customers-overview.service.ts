import { superAdminEmails } from '../super-admin/super-admin';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** Total de uma encomenda: itens + entrega + taxa do método de pagamento (igual ao admin). */
const ORDER_TOTALS_CTE = `
  WITH ot AS (
    SELECT o.id, o."userId", o.created, o.status, o.order_number, o.source,
      o."contactPhone", o."contactEmail", o."fullName",
      d.city, d.address, pm.name AS "paymentMethod", p."paymentStatus" AS "paymentStatus",
      (SELECT COALESCE(SUM(i.quantity), 0) FROM order_items i WHERE i."orderId" = o.id) AS "itemsCount",
      COALESCE((SELECT SUM(i.price * i.quantity) FROM order_items i WHERE i."orderId" = o.id), 0)
        + COALESCE(d.price, 0) + COALESCE(pm.price, 0) AS total
    FROM orders o
    LEFT JOIN order_deliveries d ON d.id = o."deliveryId"
    LEFT JOIN order_payments p ON p.id = o."paymentId"
    LEFT JOIN payment_methods pm ON pm.id = p."methodId"
    WHERE o."userId" IS NOT NULL
  )`;

/** Estados que não contam para o total gasto. */
const NOT_SPENT = `('cancelled', 'failed', 'refunded')`;
/** Pagamento online por confirmar também não conta */
const PAID_OR_OFFLINE = `COALESCE(ot."paymentStatus", '') <> 'awaiting_payment'`;

export interface CustomerSummary {
  id: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  registered: string;
  defaultPhone: string | null;
  defaultAddress: string | null;
  defaultCity: string | null;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
  lastOrderPhone: string | null;
  lastOrderCity: string | null;
}

/**
 * Visão de clientes para o admin (só leitura): resumo de todos os clientes
 * e a ficha completa de um cliente. Endpoints novos, sem impacto no website/apps.
 */
@Injectable()
export class CustomersOverviewService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async list(): Promise<CustomerSummary[]> {
    const rows = await this.db.query(`${ORDER_TOTALS_CTE}
      SELECT u.id, u.email, u."firstName", u."lastName", u.registered,
        COALESCE(u.is_blocked, false) AS "isBlocked",
        u.default_phone AS "defaultPhone", u.default_address AS "defaultAddress", u.default_city AS "defaultCity",
        COUNT(ot.id)::int AS "ordersCount",
        COALESCE(SUM(ot.total) FILTER (WHERE ot.status NOT IN ${NOT_SPENT} AND ${PAID_OR_OFFLINE}), 0)::float AS "totalSpent",
        MAX(ot.created) AS "lastOrderAt",
        (ARRAY_AGG(ot."contactPhone" ORDER BY ot.created DESC) FILTER (WHERE NULLIF(TRIM(ot."contactPhone"), '') IS NOT NULL))[1] AS "lastOrderPhone",
        (ARRAY_AGG(ot.city ORDER BY ot.created DESC) FILTER (WHERE NULLIF(TRIM(ot.city), '') IS NOT NULL))[1] AS "lastOrderCity"
      FROM users u
      LEFT JOIN ot ON ot."userId" = u.id
      WHERE u.role = 'customer' AND COALESCE(u.is_deleted, false) = false
      GROUP BY u.id
      ORDER BY u.registered DESC`);
    return rows;
  }

  /** Equipa (não clientes) com a loja associada e o último login (registo de sessões). */
  async team(includeSuperAdmin = false) {
    const hidden = includeSuperAdmin ? [] : superAdminEmails();
    return this.db.query(`
      SELECT u.id, u.email, u."firstName", u."lastName", u.registered, u.role,
        COALESCE(u.is_blocked, false) AS "isBlocked",
        s.id AS "shopId", s."shopName",
        (SELECT MAX(l.timestamp) FROM operation_log l WHERE l."userId" = u.id AND l.action = 'log in') AS "lastLogin"
      FROM users u
      LEFT JOIN LATERAL (SELECT id, "shopName" FROM shops WHERE "userId" = u.id ORDER BY updated DESC LIMIT 1) s ON true
      WHERE u.role <> 'customer' AND NOT (LOWER(u.email) = ANY($1))
      ORDER BY u.role, u."firstName"`, [hidden]);
  }

  async detail(userId: number) {
    const [user] = await this.db.query(
      `SELECT id, email, "firstName", "lastName", registered, role,
         default_phone AS "defaultPhone", default_address AS "defaultAddress", default_city AS "defaultCity",
         profile_photo_url AS "profilePhotoUrl", COALESCE(is_deleted, false) AS "isDeleted",
         COALESCE(is_blocked, false) AS "isBlocked", blocked_reason AS "blockedReason", blocked_at AS "blockedAt"
       FROM users WHERE id = $1`,
      [userId],
    );
    if (!user) {
      throw new NotFoundException(['user not found']);
    }

    const orders = await this.db.query(
      `${ORDER_TOTALS_CTE}
       SELECT id, order_number AS "orderNumber", created, status, source, "itemsCount"::int, total::float,
         "paymentMethod", "paymentStatus", city, address, "contactPhone"
       FROM ot WHERE "userId" = $1 ORDER BY created DESC`,
      [userId],
    );

    const addresses = await this.db.query(
      `SELECT d.address, d.city, COUNT(*)::int AS uses, MAX(o.created) AS "lastUsed"
       FROM orders o JOIN order_deliveries d ON d.id = o."deliveryId"
       WHERE o."userId" = $1 AND NULLIF(TRIM(d.address), '') IS NOT NULL
       GROUP BY d.address, d.city ORDER BY MAX(o.created) DESC`,
      [userId],
    );

    const phones = await this.db.query(
      `SELECT TRIM(o."contactPhone") AS phone, COUNT(*)::int AS uses, MAX(o.created) AS "lastUsed"
       FROM orders o WHERE o."userId" = $1 AND NULLIF(TRIM(o."contactPhone"), '') IS NOT NULL
       GROUP BY TRIM(o."contactPhone") ORDER BY MAX(o.created) DESC`,
      [userId],
    );

    const ratings = await this.db.query(
      `SELECT r.id, r.rating, r.comment, r.created, p.id AS "productId", p.name AS "productName"
       FROM product_ratings r LEFT JOIN products p ON p.id = r."productId"
       WHERE r."userId" = $1 ORDER BY r.created DESC`,
      [userId],
    );

    const wishlist = await this.db.query(
      `SELECT DISTINCT p.id, p.name, p.price
       FROM wishlists w
       JOIN wishlists_products_products wp ON wp."wishlistsId" = w.id
       JOIN products p ON p.id = wp."productsId"
       WHERE w."userId" = $1`,
      [userId],
    );

    const cart = await this.db.query(
      `SELECT p.id, p.name, p.price, ci.quantity, c.updated
       FROM carts c JOIN cart_items ci ON ci."cartId" = c.id JOIN products p ON p.id = ci."productId"
       WHERE c."userId" = $1 ORDER BY c.updated DESC`,
      [userId],
    );

    const devices = await this.db.query(
      `SELECT device_type AS "deviceType", device_name AS "deviceName", is_active AS "isActive", updated_at AS "lastSeen"
       FROM device_tokens WHERE user_id = $1 ORDER BY updated_at DESC`,
      [userId],
    );

    // Pagamento online ainda por confirmar não conta como gasto
    const spentOrders = orders.filter(
      (o: any) => !['cancelled', 'failed', 'refunded'].includes(o.status) && o.paymentStatus !== 'awaiting_payment',
    );
    const totalSpent = spentOrders.reduce((a: number, o: any) => a + Number(o.total || 0), 0);

    return {
      user,
      stats: {
        ordersCount: orders.length,
        totalSpent,
        averageOrder: spentOrders.length ? totalSpent / spentOrders.length : 0,
        lastOrderAt: orders[0]?.created ?? null,
        firstOrderAt: orders.length ? orders[orders.length - 1].created : null,
      },
      orders,
      addresses,
      phones,
      ratings,
      wishlist,
      cart,
      devices,
    };
  }
}
