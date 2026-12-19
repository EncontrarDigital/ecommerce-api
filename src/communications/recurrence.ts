/** Campanhas que se repetem. As horas são de Luanda (UTC+1, sem hora de verão) */
export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly';

export interface CampaignRecurrence {
  freq: RecurrenceFreq;
  /** "HH:mm", hora de Luanda */
  time: string;
  /** 0 = domingo … 6 = sábado (semanal) */
  weekday?: number;
  /** 1–28 (mensal; até 28 para existir em todos os meses) */
  monthday?: number;
  /** Último dia (inclusive), "YYYY-MM-DD" em Luanda. Vazio = sem fim */
  until?: string | null;
}

const LUANDA_OFFSET_MS = 60 * 60 * 1000;

/** Valida e limpa; lança Error com mensagem estável para o admin */
export function normalizeRecurrence(r: any): CampaignRecurrence {
  const freq = ['daily', 'weekly', 'monthly'].includes(r?.freq) ? r.freq : null;
  if (!freq) throw new Error('invalid recurrence');
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(r.time || ''));
  if (!m) throw new Error('invalid recurrence time');
  const out: CampaignRecurrence = { freq, time: `${m[1]}:${m[2]}` };
  if (freq === 'weekly') {
    const d = Number(r.weekday);
    if (!Number.isInteger(d) || d < 0 || d > 6) throw new Error('invalid recurrence weekday');
    out.weekday = d;
  }
  if (freq === 'monthly') {
    const d = Number(r.monthday);
    if (!Number.isInteger(d) || d < 1 || d > 28) throw new Error('invalid recurrence monthday');
    out.monthday = d;
  }
  if (r.until) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.until))) throw new Error('invalid recurrence end');
    out.until = String(r.until);
  }
  return out;
}

/** Próxima execução estritamente depois de `after`, ou null se já passou o fim */
export function nextRun(r: CampaignRecurrence, after: Date): Date | null {
  const [hh, mm] = r.time.split(':').map(Number);
  // Trabalhar em "hora de Luanda" com datas UTC deslocadas
  const local = new Date(after.getTime() + LUANDA_OFFSET_MS);
  const y = local.getUTCFullYear();
  const mo = local.getUTCMonth();
  const d = local.getUTCDate();
  const at = (yy: number, mmo: number, dd: number) =>
    new Date(Date.UTC(yy, mmo, dd, hh, mm) - LUANDA_OFFSET_MS);

  let candidate: Date | null = null;
  if (r.freq === 'daily') {
    candidate = at(y, mo, d);
    if (candidate <= after) candidate = at(y, mo, d + 1);
  } else if (r.freq === 'weekly') {
    const dow = local.getUTCDay();
    let delta = ((r.weekday ?? 0) - dow + 7) % 7;
    candidate = at(y, mo, d + delta);
    if (candidate <= after) candidate = at(y, mo, d + delta + 7);
  } else {
    candidate = at(y, mo, r.monthday ?? 1);
    if (candidate <= after) candidate = at(y, mo + 1, r.monthday ?? 1);
  }
  if (r.until) {
    const [uy, um, ud] = r.until.split('-').map(Number);
    const end = new Date(Date.UTC(uy, um - 1, ud + 1) - LUANDA_OFFSET_MS);
    if (candidate >= end) return null;
  }
  return candidate;
}
