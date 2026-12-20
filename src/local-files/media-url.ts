/**
 * Endereço público das imagens, num único sítio.
 *
 * As tabelas guardam só o caminho dentro do bucket (ex.: "uploads/123-foto.jpg").
 * As APIs devolvem o endereço completo, montado aqui, para apps, website e admin
 * nunca saberem onde as imagens estão guardadas. Para mudar de armazenamento
 * (ex.: Cloudflare), basta mudar MEDIA_PUBLIC_BASE_URL.
 */
const SUPABASE_PUBLIC = /\/storage\/v1\/object\/public\/[^/]+\//;

export function mediaBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.MEDIA_PUBLIC_BASE_URL || '').trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const supabase = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const bucket = (env.SUPABASE_BUCKET || 'uploads').trim();
  return `${supabase}/storage/v1/object/public/${bucket}`;
}

/** Caminho do bucket (ou endereço antigo do Supabase) → endereço público atual. Outros endereços ficam iguais */
export function mediaUrl(
  path?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!path) return null;
  let relative = path.trim();
  if (/^https?:\/\//i.test(relative)) {
    const m = SUPABASE_PUBLIC.exec(relative);
    if (!m) return relative;
    relative = relative.slice(m.index + m[0].length);
  }
  relative = relative.replace(/^\/+/, '');
  return `${mediaBaseUrl(env)}/${relative
    .split('/')
    .map((s) => encodeURIComponent(decodeURIComponentSafe(s)))
    .join('/')}`;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
