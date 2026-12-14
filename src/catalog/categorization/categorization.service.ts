import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface CategoryOption {
  id: number;
  name: string;
  /** caminho completo, ex.: "Cuidados Pessoais › Higiene" */
  path: string;
  parentId: number | null;
  /** categorias de montra (Trending, Novidades): não entram nas sugestões */
  curated: boolean;
}

export interface CategorySuggestion {
  categoryId: number;
  path: string;
  /** 0–1, quanto maior mais confiança */
  score: number;
}

/** Raízes que não são categorias de produto: montras, espelho v2 e serviços */
const CURATED = new Set(['trending', 'novidades', 'produtos', 'serviços', 'servicos']);

/**
 * Palavras-chave → categoria (pelo caminho, sem acentos). Cobre os produtos mais comuns que não
 * aparecem nos nomes das categorias. Pode crescer à medida que se vê o que fica sem sugestão.
 */
const KEYWORDS: Record<string, string> = {
  'itens para casa > cozinha':
    'colher concha espatula ralador pote panela tacho frigideira talher talheres garfo faca copo copos caneca chavena prato pratos tigela cantil lancheira garrafa termo tabua escorredor',
  'itens para casa > wc': 'sanita chuveiro cortina toalha saboneteira',
  'itens para casa':
    'lava loica lixivia detergente ambientador inseticida limpa vidros desinfetante esfregona vassoura balde mosquito repelente lenco',
  'itens para casa > decracao': 'decorativo decorativos vela velas quadro vaso jarrao enfeite',
  'cuidados pessoais': 'maquiagem maquilhagem pinceis esponja secador batom unhas gel banho sabonete desodorizante',
  'cuidados pessoais > cremes': 'creme hidratante locao',
  'cuidados pessoais > produtos para o cabelo': 'champo shampoo condicionador cabelo trancas chapinha alisador',
  'moda & vestuario > feminino': 'bolsa bolsas carteira vestido saia blusa sandalia',
  'cuidados pessoais > perfumes': 'perfume colonia fragrancia',
  'bebidas e alimentacao > bebidas > energeticos': 'red bull energetico monster',
  'bebidas e alimentacao > bebidas > gasosas': 'coca cola fanta sprite gasosa refrigerante pepsi',
  'bebidas e alimentacao > bebidas > agua': 'agua',
  'bebidas e alimentacao > bebidas > sumos': 'sumo sumos',
  'bebidas e alimentacao > alimentacao > bolachas': 'biscoito biscoitos bolacha bolachas',
  'bebidas e alimentacao > alimentacao > frescos': 'chourico chouricao fiambre queijo carne frango peixe salsicha',
  'bebidas e alimentacao > alimentacao > cereias': 'papa cereal cereais milho fuba',
  'organicos > vegetais': 'tomate repolho couve alface cebola cenoura batata pimento',
  'organicos > frutas': 'banana manga laranja maca abacaxi papaia',
  'eletrodomesticos': 'fones auscultadores colunas falantes altifalante coluna',
};

const plain = (s: string) =>
  (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/›/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

/** singular simples: "vinhos" → "vinho", "jarras" → "jarra", "electricas" → "eletrica" */
const stem = (t: string) => t.replace(/ct/g, 't').replace(/(oes|aes)$/, 'ao').replace(/es$/, '').replace(/s$/, '');

const STOPWORDS = new Set(
  'de da do das dos para com sem por em uma uns umas the and for with produto produtos artigo artigos item itens kit pack unid unidade unidades pcs pecas peca cor cores tam tamanho grande pequeno medio novo nova'.split(
    ' ',
  ),
);

function tokens(name: string): string[] {
  return Array.from(
    new Set(
      (name || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t)),
    ),
  );
}

@Injectable()
export class CategorizationService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async categories(): Promise<CategoryOption[]> {
    const rows: { id: number; name: string; parentId: number | null }[] = await this.db.query(
      `SELECT id, name, "parentCategoryId" AS "parentId" FROM categories`,
    );
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const pathOf = (id: number, guard = 0): string => {
      const c = byId.get(id);
      if (!c) return '';
      const parent = c.parentId ? pathOf(Number(c.parentId), guard + 1) : '';
      return guard > 10 || !parent ? c.name.trim() : `${parent} › ${c.name.trim()}`;
    };
    const rootOf = (id: number, guard = 0): number => {
      const c = byId.get(id);
      return c?.parentId && guard < 10 ? rootOf(Number(c.parentId), guard + 1) : id;
    };
    return rows
      .map((r) => {
        const id = Number(r.id);
        const root = byId.get(rootOf(id));
        return {
          id,
          name: r.name.trim(),
          path: pathOf(id),
          parentId: r.parentId ? Number(r.parentId) : null,
          curated: CURATED.has((root?.name || '').trim().toLowerCase()),
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path, 'pt'));
  }

  /**
   * Sugestões para os produtos sem categoria: palavras do nome comparadas com os produtos já
   * categorizados (que categorias têm produtos com essas palavras) + categorias habituais da mesma loja.
   */
  async suggestions(): Promise<Record<number, CategorySuggestion[]>> {
    const cats = await this.categories();
    const catById = new Map(cats.map((c) => [c.id, c]));
    const parents = new Set(cats.filter((c) => c.parentId).map((c) => c.parentId));

    const targets: { id: number; name: string; shopId: number | null }[] = await this.db.query(
      `SELECT p.id, p.name, p."shopId" FROM products p
        WHERE NOT p.is_deleted
          AND NOT EXISTS (SELECT 1 FROM categories_products_products c WHERE c."productsId" = p.id)`,
    );
    const known: { name: string; shopId: number | null; categoryId: number }[] = await this.db.query(
      `SELECT p.name, p."shopId", c."categoriesId" AS "categoryId"
         FROM categories_products_products c JOIN products p ON p.id = c."productsId"
        WHERE NOT p.is_deleted`,
    );

    // palavra → categoria → nº de produtos; loja → categoria → nº de produtos
    const byToken = new Map<string, Map<number, number>>();
    const byShop = new Map<number, Map<number, number>>();
    const bump = (m: Map<number, number>, k: number) => m.set(k, (m.get(k) || 0) + 1);
    const usable = (c?: CategoryOption) => !!c && !c.curated && !parents.has(c.id);
    for (const k of known) {
      const cat = catById.get(Number(k.categoryId));
      if (!cat || !usable(cat)) continue;
      for (const t of tokens(k.name)) {
        if (!byToken.has(t)) byToken.set(t, new Map());
        bump(byToken.get(t)!, cat.id);
      }
      if (k.shopId) {
        if (!byShop.has(Number(k.shopId))) byShop.set(Number(k.shopId), new Map());
        bump(byShop.get(Number(k.shopId))!, cat.id);
      }
    }

    // nome da categoria (só a última parte) → categorias; palavras-chave → categoria
    const byCatWord = new Map<string, number[]>();
    for (const c of cats) {
      if (c.curated) continue;
      for (const t of tokens(c.name)) {
        const k = stem(t);
        byCatWord.set(k, [...(byCatWord.get(k) || []), c.id]);
      }
    }
    const byPath = new Map(cats.filter((c) => !c.curated).map((c) => [plain(c.path), c.id]));
    const byKeyword = new Map<string, number>();
    for (const [path, words] of Object.entries(KEYWORDS)) {
      const cid = byPath.get(plain(path));
      if (cid) for (const w of words.split(' ')) byKeyword.set(stem(w), cid);
    }

    const out: Record<number, CategorySuggestion[]> = {};
    for (const p of targets) {
      const score = new Map<number, number>();
      const add = (cid: number, v: number) => score.set(cid, (score.get(cid) || 0) + v);
      const toks = tokens(p.name);
      for (const t of toks) {
        const st = stem(t);
        // 1) palavra-chave conhecida
        const kw = byKeyword.get(st);
        if (kw) add(kw, 1);
        // 2) a palavra é o nome de uma categoria ("vinho" → Vinhos)
        for (const cid of byCatWord.get(st) || []) add(cid, 0.9);
        // 3) produtos já categorizados com a mesma palavra (palavras raras pesam mais)
        const m = byToken.get(t);
        if (m) {
          const total = Array.from(m.values()).reduce((x, y) => x + y, 0);
          const weight = 0.8 / Math.sqrt(m.size);
          for (const [cid, n] of m) add(cid, (n / total) * weight);
        }
      }
      // 4) desempate pelas categorias habituais da loja (só entre as que já têm evidência)
      const shop = p.shopId ? byShop.get(Number(p.shopId)) : undefined;
      if (shop && score.size) {
        const total = Array.from(shop.values()).reduce((x, y) => x + y, 0);
        for (const cid of Array.from(score.keys())) add(cid, 0.15 * ((shop.get(cid) || 0) / total));
      }
      out[Number(p.id)] = Array.from(score.entries())
        .filter(([cid, v]) => v >= 0.3 && catById.has(cid))
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([cid, v]) => ({
          categoryId: cid,
          path: catById.get(cid)!.path,
          score: Math.min(1, Math.round(v * 100) / 100),
        }));
    }
    return out;
  }

  private async assertCategories(categoryIds: number[]) {
    if (!categoryIds.length) return;
    const rows = await this.db.query(`SELECT id FROM categories WHERE id = ANY($1::int[])`, [categoryIds]);
    if (rows.length !== new Set(categoryIds).size) throw new BadRequestException('Categoria inexistente');
  }

  /** Junta as categorias a todos os produtos indicados (não retira as que já tenham). */
  async assign(productIds: number[], categoryIds: number[]): Promise<{ links: number }> {
    if (!productIds.length || !categoryIds.length) throw new BadRequestException('Indica produtos e categorias');
    await this.assertCategories(categoryIds);
    const res = await this.db.query(
      `INSERT INTO categories_products_products ("categoriesId", "productsId")
       SELECT c, p FROM unnest($1::int[]) AS c CROSS JOIN unnest($2::int[]) AS p
        WHERE EXISTS (SELECT 1 FROM products WHERE id = p)
       ON CONFLICT DO NOTHING`,
      [categoryIds, productIds],
    );
    return { links: Array.isArray(res) ? Number(res[1] ?? 0) : 0 };
  }

  async productCategories(productId: number): Promise<CategoryOption[]> {
    const exists = await this.db.query(`SELECT 1 FROM products WHERE id = $1`, [productId]);
    if (!exists.length) throw new NotFoundException('Produto não encontrado');
    const ids: { id: number }[] = await this.db.query(
      `SELECT "categoriesId" AS id FROM categories_products_products WHERE "productsId" = $1`,
      [productId],
    );
    const set = new Set(ids.map((r) => Number(r.id)));
    return (await this.categories()).filter((c) => set.has(c.id));
  }

  /** Substitui as categorias de um produto pelas indicadas. */
  async setProductCategories(productId: number, categoryIds: number[]): Promise<CategoryOption[]> {
    await this.productCategories(productId); // 404
    await this.assertCategories(categoryIds);
    await this.db.transaction(async (m) => {
      await m.query(
        `DELETE FROM categories_products_products WHERE "productsId" = $1 AND NOT ("categoriesId" = ANY($2::int[]))`,
        [productId, categoryIds],
      );
      if (categoryIds.length) {
        await m.query(
          `INSERT INTO categories_products_products ("categoriesId", "productsId")
           SELECT c, $1 FROM unnest($2::int[]) AS c ON CONFLICT DO NOTHING`,
          [productId, categoryIds],
        );
      }
    });
    return this.productCategories(productId);
  }
}
