import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { FALLBACK_MARGIN_PCT, GLOBAL_MARGIN_SETTING, salePrice } from './shop-margin';

export interface ShopMarginInfo {
  shopId: number;
  /** margem própria da loja; null = usa a global */
  commissionPct: number | null;
  globalPct: number;
  effectivePct: number;
  products: number;
  /** produtos cujo preço atual não corresponde à margem em vigor */
  productsOffMargin: number;
}

@Injectable()
export class ShopMarginService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async globalPct(): Promise<number> {
    const rows = await this.db.query('SELECT value FROM settings WHERE name = $1 LIMIT 1', [
      GLOBAL_MARGIN_SETTING,
    ]);
    const v = Number(rows[0]?.value);
    return Number.isFinite(v) && v >= 0 ? v : FALLBACK_MARGIN_PCT;
  }

  async effectivePct(shopId?: number | null): Promise<number> {
    if (shopId) {
      const rows = await this.db.query('SELECT commission_pct FROM shops WHERE id = $1', [shopId]);
      const own = rows[0]?.commission_pct;
      if (own !== null && own !== undefined) return Number(own);
    }
    return this.globalPct();
  }

  async priceFor(purchasePrice: number, shopId?: number | null): Promise<number> {
    return salePrice(purchasePrice, await this.effectivePct(shopId));
  }

  async info(shopId: number): Promise<ShopMarginInfo> {
    const shop = await this.db.query('SELECT id, commission_pct FROM shops WHERE id = $1', [shopId]);
    if (!shop.length) throw new NotFoundException('Loja não encontrada');
    const own = shop[0].commission_pct;
    const globalPct = await this.globalPct();
    const effectivePct = own !== null && own !== undefined ? Number(own) : globalPct;
    const [counts] = await this.db.query(
      `SELECT count(*)::int AS products,
              count(*) FILTER (
                WHERE "purchasePrice" > 0
                  AND price <> round("purchasePrice" * (1 + $2 / 100.0))
              )::int AS off
         FROM products WHERE "shopId" = $1`,
      [shopId, effectivePct],
    );
    return {
      shopId,
      commissionPct: own !== null && own !== undefined ? Number(own) : null,
      globalPct,
      effectivePct,
      products: counts.products,
      productsOffMargin: counts.off,
    };
  }

  /** Grava a margem da loja e, se pedido, recalcula o preço de todos os produtos dela. */
  async update(shopId: number, commissionPct: number | null, recalculate: boolean) {
    await this.info(shopId); // 404 se não existir
    await this.db.query('UPDATE shops SET commission_pct = $2, updated = now() WHERE id = $1', [
      shopId,
      commissionPct,
    ]);
    let updatedProducts = 0;
    if (recalculate) {
      const pct = await this.effectivePct(shopId);
      const res = await this.db.query(
        `UPDATE products
            SET price = round("purchasePrice" * (1 + $2 / 100.0)), updated = now()
          WHERE "shopId" = $1 AND "purchasePrice" > 0
            AND price <> round("purchasePrice" * (1 + $2 / 100.0))`,
        [shopId, pct],
      );
      updatedProducts = Array.isArray(res) ? Number(res[1] ?? 0) : 0;
    }
    return { ...(await this.info(shopId)), updatedProducts };
  }

  /** usado pelo preço de venda por omissão */
  salePrice = salePrice;
}
