import { createHmac, timingSafeEqual } from 'crypto';
import { CampaignLink } from './models/campaign.entity';

/** Escapa texto para HTML */
export function escapeHtml(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Ligação de cancelar subscrição: u:<id> (utilizador) ou c:<id> (contacto), assinada, sem prazo */
export function unsubscribeToken(recipientKey: string, secret: string): string {
  const sig = createHmac('sha256', secret)
    .update(`unsubscribe:${recipientKey}`)
    .digest('base64url')
    .slice(0, 32);
  return `${Buffer.from(recipientKey).toString('base64url')}.${sig}`;
}

/** Devolve o destinatário (u:<id> ou c:<id>) se a assinatura for válida */
export function verifyUnsubscribeToken(
  token: string | undefined,
  secret: string,
): string | null {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  let key: string;
  try {
    key = Buffer.from(payload, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!/^[uc]:\d+$/.test(key)) return null;
  const expected = unsubscribeToken(key, secret).split('.')[1];
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? key : null;
}

/** Dados do push para a app abrir o destino (as apps leem type, id e url) */
export function pushData(
  campaignId: number,
  link: CampaignLink | null | undefined,
): Record<string, string> {
  const l = link || { type: 'none' };
  return {
    campaignId: String(campaignId),
    type: l.type === 'none' ? 'promotion' : l.type,
    id: l.id != null ? String(l.id) : '',
    url: l.type === 'url' ? l.url || '' : '',
  };
}

/**
 * Email de campanha com a marca: pré-cabeçalho escondido, cabeçalho, conteúdo e rodapé
 * com "Cancelar subscrição" (obrigatório em email de marketing).
 */
export function campaignEmailHtml(opts: {
  html: string;
  preheader?: string | null;
  unsubscribeUrl?: string | null;
  reason?: string;
}): string {
  const pre = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(
        opts.preheader,
      )}</div>`
    : '';
  const footer = opts.unsubscribeUrl
    ? `${escapeHtml(
        opts.reason || 'Recebeste este email porque és cliente da Encontrar Shopping.',
      )}<br><a href="${escapeHtml(
        opts.unsubscribeUrl,
      )}" style="color:#6b7280">Cancelar subscrição</a>`
    : 'Email de teste.';
  return `<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f5">${pre}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;color:#1f2937">
<tr><td style="background:#DC9E00;padding:16px 24px;font-size:20px;font-weight:bold;color:#ffffff">Encontrar Shopping</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.55">${opts.html}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5">${footer}<br>Encontrar Shopping · Luanda, Angola · <a href="https://encontrarshopping.com" style="color:#6b7280">encontrarshopping.com</a></td></tr>
</table></td></tr></table></body></html>`;
}
