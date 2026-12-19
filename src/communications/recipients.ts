import { isEmail } from 'class-validator';

/** Lista de emails a partir de texto ("a@x.com, b@y.com; c@z.com") ou de um array; minúsculas, sem repetidos */
export function parseRecipients(value: unknown): string[] {
  const parts = Array.isArray(value)
    ? value
    : typeof value === 'string'
    ? [value]
    : [];
  const out = parts
    .flatMap((p) => String(p).split(/[,;\n]/))
    .map((e) =>
      e
        .trim()
        .replace(/^.*<([^>]+)>.*$/, '$1')
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean);
  return [...new Set(out)];
}

export function invalidRecipients(emails: string[]): string[] {
  return emails.filter((e) => !isEmail(e));
}

/** Endereços fora dos domínios ou emails permitidos (só aplicado quando a lista não está vazia, ex.: staging) */
export function blockedRecipients(
  emails: string[],
  allowedDomains: string[],
): string[] {
  if (!allowedDomains.length) return [];
  // Cada entrada é um domínio (encontrarshopping.com) ou um email exato (pessoa@gmail.com)
  return emails.filter(
    (e) =>
      !allowedDomains.includes(e) &&
      !allowedDomains.includes(e.split('@')[1] || ''),
  );
}

/** "Nome <email>" com o nome entre aspas quando tem caracteres especiais */
export function formatAddress(
  name: string | null | undefined,
  email: string,
): string {
  const n = (name || '').replace(/["\r\n<>]/g, '').trim();
  return n ? `"${n}" <${email}>` : email;
}

/** Texto simples a partir do HTML, para clientes de email sem HTML */
export function htmlToText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/li)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
