/**
 * IBAN angolano: AO + 2 dígitos de controlo + 21 dígitos (a WiPay exige AO06).
 * Ignora espaços e aceita minúsculas, como a WiPay.
 */
export function normalizeIban(value?: string | null): string {
  return (value || '').replace(/[\s-]+/g, '').toUpperCase();
}

/** Valida o formato AO06 + 21 dígitos e os dígitos de controlo (ISO 13616, mod 97) */
export function isValidAngolanIban(value?: string | null): boolean {
  const iban = normalizeIban(value);
  if (!/^AO06\d{21}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of numeric) {
    remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

/** AO06*****************0001 (como a WiPay devolve) */
export function maskIban(value?: string | null): string {
  const iban = normalizeIban(value);
  if (iban.length < 8) return iban;
  return iban.slice(0, 4) + '*'.repeat(iban.length - 8) + iban.slice(-4);
}
