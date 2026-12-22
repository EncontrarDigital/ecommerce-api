import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

export const SHOW_UNCATEGORIZED_SETTING = 'Mostrar produtos sem categoria';
const TTL_MS = 60_000;

type Snapshot = { at: number; inactiveCategoryIds: Set<number>; hiddenProductIds: Set<number> };

/**
 * O que o público (apps, website, chatbot) não vê por causa das categorias:
 * - categorias desativadas pelo admin, e as subcategorias delas;
 * - produtos cujas categorias estão todas desativadas com "esconder produtos";
 * - produtos sem categoria, quando a setting "Mostrar produtos sem categoria" está desligada.
 * Fica em memória 1 minuto; invalidate() depois de mudar uma categoria ou a setting.
 */
@Injectable()
export class CatalogVisibilityService {
  private snap: Snapshot | null = null;
  private loading: Promise<Snapshot> | null = null;

  constructor(private readonly db: DataSource) {}

  invalidate(): void {
    this.snap = null;
  }

  async inactiveCategoryIds(): Promise<Set<number>> {
    return (await this.get()).inactiveCategoryIds;
  }

  async hiddenProductIds(): Promise<Set<number>> {
    return (await this.get()).hiddenProductIds;
  }

  async isProductHidden(id: number): Promise<boolean> {
    return (await this.hiddenProductIds()).has(Number(id));
  }

  /** Tira da lista os produtos escondidos pelas categorias */
  async filterProducts<T extends { id: number }>(products: T[]): Promise<T[]> {
    const hidden = await this.hiddenProductIds();
    return hidden.size ? products.filter((p) => !hidden.has(Number(p.id))) : products;
  }

  /** Condição SQL para query builders (devolve null quando não há nada a esconder) */
  async hiddenProductsSql(alias = 'product'): Promise<{ sql: string; params: Record<string, unknown> } | null> {
    const hidden = [...(await this.hiddenProductIds())];
    if (!hidden.length) return null;
    return { sql: `${alias}.id NOT IN (:...catalogHiddenIds)`, params: { catalogHiddenIds: hidden } };
  }

  private async get(): Promise<Snapshot> {
    if (this.snap && Date.now() - this.snap.at < TTL_MS) return this.snap;
    if (!this.loading) {
      this.loading = this.load()
        .then((s) => (this.snap = s))
        .finally(() => (this.loading = null));
    }
    return this.loading;
  }

  private async load(): Promise<Snapshot> {
    const off: { id: number; hide: boolean }[] = await this.db.query(
      `WITH RECURSIVE off(id, hide) AS (
         SELECT id, hide_products FROM categories WHERE active = false
         UNION
         SELECT c.id, off.hide FROM categories c JOIN off ON c."parentCategoryId" = off.id
       )
       SELECT id, bool_or(hide) AS hide FROM off GROUP BY id`,
    );
    const hidden: { id: number }[] = off.some((o) => o.hide)
      ? await this.db.query(
          `SELECT cp."productsId" AS id
             FROM categories_products_products cp
             LEFT JOIN (SELECT unnest($1::int[]) AS id) h ON h.id = cp."categoriesId"
            GROUP BY cp."productsId"
           HAVING bool_and(h.id IS NOT NULL)`,
          [off.filter((o) => o.hide).map((o) => Number(o.id))],
        )
      : [];
    const setting: { value: string }[] = await this.db.query(`SELECT value FROM settings WHERE name = $1 LIMIT 1`, [
      SHOW_UNCATEGORIZED_SETTING,
    ]);
    const showUncategorized = (setting[0]?.value ?? 'true') !== 'false';
    const uncategorized: { id: number }[] = showUncategorized
      ? []
      : await this.db.query(
          `SELECT p.id FROM products p
            WHERE NOT EXISTS (SELECT 1 FROM categories_products_products c WHERE c."productsId" = p.id)`,
        );
    return {
      at: Date.now(),
      inactiveCategoryIds: new Set(off.map((o) => Number(o.id))),
      hiddenProductIds: new Set([...hidden, ...uncategorized].map((r) => Number(r.id))),
    };
  }
}
