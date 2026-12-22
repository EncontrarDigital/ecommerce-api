import { DataSource } from 'typeorm';
import { mediaUrl } from '../../local-files/media-url';

export type MissingPhoto = {
  id: number;
  name: string;
  price: number | null;
  visible: boolean;
  /** sem-foto: nenhum registo de foto; partida: a 1.ª foto não existe no armazenamento */
  reason: 'sem-foto' | 'partida';
  /** foto partida a substituir (a 1.ª pela ordem do produto) */
  photoId: number | null;
};

const TTL_MS = 10 * 60 * 1000;
let cached: { at: number; data: MissingPhoto[] } | null = null;
let loading: Promise<MissingPhoto[]> | null = null;

/** Esquecer a lista (depois de carregar ou apagar fotos) */
export function invalidateMissingPhotos() {
  cached = null;
}

/**
 * Produtos sem foto ou com a 1.ª foto partida (ficheiro em falta no armazenamento).
 * A verificação é um HEAD ao domínio de media: as fotos existentes estão no KV e os 404 também,
 * por isso quase não gasta leituras da B2. Respostas 5xx (B2 indisponível) não contam como partida.
 */
export async function findMissingPhotos(db: DataSource): Promise<MissingPhoto[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.data;
  if (!loading) {
    loading = load(db)
      .then((data) => ((cached = { at: Date.now(), data }), data))
      .finally(() => (loading = null));
  }
  return loading;
}

async function load(db: DataSource): Promise<MissingPhoto[]> {
  const rows: { id: number; name: string; price: string | null; visible: boolean; order: string | null; photos: any }[] =
    await db.query(
      `SELECT p.id, p.name, p.price, p.visible, p."photosOrder" AS order,
              COALESCE(json_agg(json_build_object('id', ph.id, 'path', ph.path, 'thumb', ph."thumbnailPath"))
                       FILTER (WHERE ph.id IS NOT NULL), '[]') AS photos
         FROM products p
         LEFT JOIN product_photos ph ON ph."productId" = p.id
        WHERE NOT p.is_deleted
        GROUP BY p.id`,
    );
  const out: MissingPhoto[] = [];
  const checks: { row: (typeof rows)[number]; photo: { id: number; path: string; thumb: string | null } }[] = [];
  for (const row of rows) {
    const photos: { id: number; path: string; thumb: string | null }[] = row.photos || [];
    const base = { id: Number(row.id), name: (row.name || '').trim(), price: row.price == null ? null : Number(row.price), visible: !!row.visible };
    if (!photos.length) {
      out.push({ ...base, reason: 'sem-foto', photoId: null });
      continue;
    }
    const order = (row.order || '').split(',').map(Number).filter(Boolean);
    photos.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9) || a.id - b.id);
    checks.push({ row, photo: photos[0] });
  }
  const queue = [...checks];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let c; (c = queue.shift()); ) {
        const url = mediaUrl(c.photo.thumb || c.photo.path);
        if (!url) continue;
        try {
          const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
          if (res.status === 404) {
            const r = c.row;
            out.push({ id: Number(r.id), name: (r.name || '').trim(), price: r.price == null ? null : Number(r.price), visible: !!r.visible, reason: 'partida', photoId: c.photo.id });
          }
        } catch {
          /* rede/timeout: não conta */
        }
      }
    }),
  );
  return out.sort((a, b) => Number(b.visible) - Number(a.visible) || a.name.localeCompare(b.name));
}
