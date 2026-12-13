/**
 * Margem de lucro (comissão) da plataforma sobre o preço de compra da loja.
 * Ordem: margem da loja (shops.commission_pct) → setting global "Comissão" → 10%.
 * A mesma fórmula existe no Core (ProductsService.calculatePrice): manter as duas iguais.
 */
export const GLOBAL_MARGIN_SETTING = 'Comissão';
export const FALLBACK_MARGIN_PCT = 10;

export function salePrice(purchasePrice: number, marginPct: number): number {
  const base = Number(purchasePrice) || 0;
  return Math.round(base * (1 + Number(marginPct) / 100));
}
