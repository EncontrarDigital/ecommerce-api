import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { describeLog } from './log-describe';

/** Angola não tem hora de verão: UTC+1 todo o ano */
export const LUANDA_OFFSET_MS = 60 * 60 * 1000;

export interface ReportLog {
  id: number;
  userId: number;
  action: string;
  entity: string;
  entityId?: string | null;
  description?: string | null;
  details?: any;
  timestamp: Date | string;
}

export interface ReportUser {
  id: number;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  role?: string | null;
}

export interface ReportPeriod {
  start: Date;
  end: Date;
  /** ex.: "17/12/2026" ou "13/12 a 19/12/2026" */
  label: string;
  /** dia (alertas diários) ou semana (resumo de sexta-feira) */
  kind: 'day' | 'week';
}

interface Row {
  time: string;
  who: string;
  what: string;
}

export interface ReportData {
  period: ReportPeriod;
  previousTotal: number | null;
  totals: {
    team: number;
    teamPeople: number;
    customers: number;
    customerPeople: number;
    deletes: number;
    sensitive: number;
    failedLogins: number;
  };
  people: Array<{
    name: string;
    role: string;
    total: number;
    created: number;
    updated: number;
    deleted: number;
    areas: string;
    first: string;
    last: string;
  }>;
  areas: Array<{
    area: string;
    created: number;
    updated: number;
    deleted: number;
    total: number;
  }>;
  customerAreas: Array<{ area: string; total: number }>;
  sensitive: Row[];
  security: {
    adminLogins: Array<{
      name: string;
      role: string;
      count: number;
      ips: string;
    }>;
    failures: Array<{
      email: string;
      outcome: string;
      count: number;
      ips: string;
      last: string;
    }>;
  };
  detail: Row[];
  detailTruncated: number;
  /** semanal: alterações e logins falhados por dia */
  days: Array<{ label: string; team: number; failed: number }>;
  /** logins falhados por email (mais simples de ler que por motivo) */
  failedAccess: Array<{
    email: string;
    attempts: number;
    locked: boolean;
    last: string;
  }>;
}

const AREA_LABELS: Record<string, string> = {
  products: 'Produtos',
  'products-approval': 'Aprovação de produtos',
  categorization: 'Categorização',
  categories: 'Categorias',
  orders: 'Encomendas',
  returns: 'Devoluções',
  shops: 'Lojas',
  'my-shop': 'Loja (portal do lojista)',
  shopkeepersales: 'Vendas de lojista',
  promotions: 'Promoções',
  users: 'Utilizadores',
  settings: 'Definições',
  'payment-methods': 'Métodos de pagamento',
  payments: 'Pagamentos',
  'delivery-methods': 'Métodos de entrega',
  'delivery-settings': 'Definições de entrega',
  banners: 'Banners',
  'splash-screens': 'Ecrãs de arranque',
  pages: 'Páginas',
  faqs: 'FAQs',
  notifications: 'Notificações',
  'attribute-types': 'Tipos de atributo',
  'search-tags': 'Etiquetas de pesquisa',
  codes: 'Códigos',
  import: 'Importação',
  export: 'Exportação',
  'app-stores': 'Lojas de apps',
  carts: 'Carrinho',
  wishlists: 'Favoritos',
  address: 'Moradas',
  feedback: 'Opiniões',
  chat: 'Chat',
  auth: 'Acessos',
};

/** Áreas onde qualquer alteração da equipa merece atenção */
const SENSITIVE_AREAS = new Set([
  'users',
  'settings',
  'payment-methods',
  'payments',
  'delivery-settings',
  'delivery-methods',
  'codes',
  'app-stores',
]);

const ACTION_LABELS: Record<string, string> = {
  create: 'Criou',
  update: 'Alterou',
  delete: 'Apagou',
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  manager: 'Gestor',
  sales: 'Vendas',
  shoper: 'Lojista',
  customer: 'Cliente',
  disabled: 'Desativado',
};

const LOGIN_FAILURES: Record<string, string> = {
  'login failed': 'Palavra-passe errada',
  'login locked': 'Bloqueado por tentativas',
  'login blocked': 'Tentativa com conta bloqueada',
};

const DETAIL_LIMIT = 400;
const LIST_LIMIT = 60;

export function areaKey(entity: string): string {
  return String(entity || '').toLowerCase();
}

export function areaLabel(entity: string): string {
  const key = areaKey(entity);
  return (
    AREA_LABELS[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : '—')
  );
}

export function userName(
  user?: ReportUser | null,
  fallbackId?: number,
): string {
  if (!user) return fallbackId ? `Utilizador #${fallbackId}` : 'Desconhecido';
  const name = `${user.firstName || ''} ${user.lastName || ''}`
    .replace(/\s+/g, ' ')
    .trim();
  return name || user.email || `Utilizador #${user.id}`;
}

/** Dia de calendário em Luanda: [00:00, 24:00) */
export function luandaDay(date: Date): ReportPeriod {
  const local = new Date(date.getTime() + LUANDA_OFFSET_MS);
  const startUtc =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) -
    LUANDA_OFFSET_MS;
  const start = new Date(startUtc);
  const end = new Date(startUtc + 24 * 60 * 60 * 1000);
  const label = `${String(local.getUTCDate()).padStart(2, '0')}/${String(
    local.getUTCMonth() + 1,
  ).padStart(2, '0')}/${local.getUTCFullYear()}`;
  return { start, end, label, kind: 'day' };
}

function ddmm(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(
    d.getUTCMonth() + 1,
  ).padStart(2, '0')}`;
}

/** Semana que termina em `end` (ex.: sexta às 21:00): [end - 7 dias, end) */
export function luandaWeek(end: Date): ReportPeriod {
  const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  const a = new Date(start.getTime() + LUANDA_OFFSET_MS);
  const b = new Date(end.getTime() - 1 + LUANDA_OFFSET_MS);
  return {
    start,
    end,
    label: `${ddmm(a)} a ${ddmm(b)}/${b.getUTCFullYear()}`,
    kind: 'week',
  };
}

/** Sexta-feira às 21:00 de Luanda da semana de `date` (a última que já passou) */
export function lastFriday21(date: Date): Date {
  const local = new Date(date.getTime() + LUANDA_OFFSET_MS);
  const back = (local.getUTCDay() - 5 + 7) % 7;
  let friday =
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate() - back,
      21,
    ) - LUANDA_OFFSET_MS;
  if (friday > date.getTime()) friday -= 7 * 24 * 60 * 60 * 1000;
  return new Date(friday);
}

function luandaTime(ts: Date | string, withDate = false): string {
  const d = new Date(new Date(ts).getTime() + LUANDA_OFFSET_MS);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(
    d.getUTCMinutes(),
  ).padStart(2, '0')}`;
  return withDate ? `${ddmm(d)} ${hm}` : hm;
}

/** Só conta como cliente quem tem papel de cliente; contas já apagadas ficam na equipa */
function isStaff(user?: ReportUser | null): boolean {
  return user?.role !== 'customer';
}

function describe(log: ReportLog): {
  text: string;
  system: boolean;
  priceChanged: boolean;
} {
  const d = describeLog({
    action: log.action,
    entity: log.entity,
    entityId: log.entityId ?? undefined,
    details: log.details,
    description: log.description,
  });
  // frases genéricas trazem o nome técnico (ex.: "Apagou Search-tags #5")
  const raw = String(log.entity || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = raw
    ? d.text.replace(
        new RegExp(` ${raw}(?= |$)`),
        ` ${areaLabel(log.entity).toLowerCase()}`,
      )
    : d.text;
  return {
    text,
    system: d.system,
    priceChanged: d.changes.some(
      (c) => c.label === 'preço' || c.label === 'preço de compra',
    ),
  };
}

function isSensitive(log: ReportLog, priceChanged: boolean): boolean {
  if (log.action === 'delete') return true;
  const area = areaKey(log.entity);
  // iniciar o pagamento online de uma encomenda é o checkout normal, não uma alteração
  if (area === 'payments' && log.action === 'create') return false;
  if (SENSITIVE_AREAS.has(area)) return true;
  return area === 'products' && log.action === 'update' && priceChanged;
}

/** Junta linhas seguidas iguais (mesma pessoa e mesma ação): "Fez X (6×)", com o intervalo de horas */
export function collapseRows(rows: Row[]): Row[] {
  const out: Array<Row & { n: number; firstTime: string }> = [];
  for (const r of rows) {
    const prev = out[out.length - 1];
    if (prev && prev.who === r.who && prev.what === r.what) {
      prev.n++;
      const end = r.time.split(' ').pop();
      prev.time = prev.firstTime.endsWith(end)
        ? prev.firstTime
        : `${prev.firstTime}–${end}`;
    } else {
      out.push({ ...r, n: 1, firstTime: r.time });
    }
  }
  return out.map(({ n, firstTime, ...r }) =>
    n > 1 ? { ...r, what: `${r.what} (${n}×)` } : r,
  );
}

function topAreas(counts: Map<string, number>, n = 3): string {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${areaLabel(k)} (${v})`)
    .join(', ');
}

export function buildReport(
  logs: ReportLog[],
  users: ReportUser[],
  period: ReportPeriod,
  previousTotal: number | null,
): ReportData {
  const byId = new Map(users.map((u) => [u.id, u]));
  const sorted = [...logs].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  const people = new Map<
    number,
    {
      total: number;
      created: number;
      updated: number;
      deleted: number;
      areas: Map<string, number>;
      first: Date;
      last: Date;
    }
  >();
  const areas = new Map<
    string,
    { created: number; updated: number; deleted: number }
  >();
  const customerAreas = new Map<string, number>();
  const customerPeople = new Set<number>();
  const adminLogins = new Map<number, { count: number; ips: Set<string> }>();
  const failures = new Map<
    string,
    {
      email: string;
      outcome: string;
      count: number;
      ips: Set<string>;
      last: Date;
    }
  >();
  const sensitive: Row[] = [];
  const detail: Row[] = [];
  let team = 0;
  let customers = 0;
  let deletes = 0;
  const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const dayKey = (d: Date) => {
    const l = new Date(d.getTime() + LUANDA_OFFSET_MS);
    return `${WEEKDAYS[l.getUTCDay()]} ${ddmm(l)}`;
  };
  const days = new Map<string, { team: number; failed: number }>();
  if (period.kind === 'week') {
    // todos os dias da semana aparecem, mesmo sem atividade
    for (
      let t = period.start.getTime();
      t < period.end.getTime();
      t += 24 * 60 * 60 * 1000
    ) {
      days.set(dayKey(new Date(t)), { team: 0, failed: 0 });
    }
    days.set(
      dayKey(new Date(period.end.getTime() - 1)),
      days.get(dayKey(new Date(period.end.getTime() - 1))) || {
        team: 0,
        failed: 0,
      },
    );
  }
  const bump = (d: Date, k: 'team' | 'failed') => {
    const e = days.get(dayKey(d)) || { team: 0, failed: 0 };
    e[k]++;
    days.set(dayKey(d), e);
  };
  const access = new Map<
    string,
    { attempts: number; locked: boolean; last: Date }
  >();

  for (const log of sorted) {
    const user = byId.get(log.userId);
    const ts = new Date(log.timestamp);
    const area = areaKey(log.entity);

    if (area === 'auth') {
      if (
        log.action === 'log in' &&
        // registos antigos não têm "area": conta se a pessoa é da equipa
        (log.details?.area
          ? log.details.area === 'admin'
          : isStaff(user) && !!user) &&
        log.userId
      ) {
        const entry = adminLogins.get(log.userId) || {
          count: 0,
          ips: new Set<string>(),
        };
        entry.count++;
        if (log.details?.ip) entry.ips.add(String(log.details.ip));
        adminLogins.set(log.userId, entry);
      } else if (LOGIN_FAILURES[log.action]) {
        const email = String(
          log.details?.email || user?.email || '—',
        ).toLowerCase();
        const key = `${email}|${log.action}`;
        const entry = failures.get(key) || {
          email,
          outcome: LOGIN_FAILURES[log.action],
          count: 0,
          ips: new Set<string>(),
          last: ts,
        };
        entry.count++;
        entry.last = ts;
        if (log.details?.ip) entry.ips.add(String(log.details.ip));
        failures.set(key, entry);
        const acc = access.get(email) || {
          attempts: 0,
          locked: false,
          last: ts,
        };
        if (log.action === 'login locked') acc.locked = true;
        else acc.attempts++;
        acc.last = ts;
        access.set(email, acc);
        bump(ts, 'failed');
      }
      continue;
    }
    if (!ACTION_LABELS[log.action]) continue;
    const described = describe(log);
    // ações automáticas (notificações do browser, chat): não contam como trabalho
    if (described.system) continue;

    if (!isStaff(user)) {
      customers++;
      if (log.userId) customerPeople.add(log.userId);
      customerAreas.set(area, (customerAreas.get(area) || 0) + 1);
      continue;
    }

    team++;
    bump(ts, 'team');
    if (log.action === 'delete') deletes++;
    const p = people.get(log.userId) || {
      total: 0,
      created: 0,
      updated: 0,
      deleted: 0,
      areas: new Map<string, number>(),
      first: ts,
      last: ts,
    };
    p.total++;
    if (log.action === 'create') p.created++;
    if (log.action === 'update') p.updated++;
    if (log.action === 'delete') p.deleted++;
    p.areas.set(area, (p.areas.get(area) || 0) + 1);
    p.last = ts;
    people.set(log.userId, p);

    const a = areas.get(area) || { created: 0, updated: 0, deleted: 0 };
    if (log.action === 'create') a.created++;
    if (log.action === 'update') a.updated++;
    if (log.action === 'delete') a.deleted++;
    areas.set(area, a);

    const row = {
      time: luandaTime(ts, period.kind === 'week'),
      who: userName(user, log.userId),
      what: described.text,
    };
    if (isSensitive(log, described.priceChanged)) sensitive.push(row);
    detail.push(row);
  }

  return {
    period,
    previousTotal,
    totals: {
      team,
      teamPeople: people.size,
      customers,
      customerPeople: customerPeople.size,
      deletes,
      sensitive: sensitive.length,
      failedLogins: [...failures.values()].reduce((s, f) => s + f.count, 0),
    },
    people: [...people.entries()]
      .map(([id, p]) => ({
        name: userName(byId.get(id), id),
        role: ROLE_LABELS[byId.get(id)?.role || ''] || '—',
        total: p.total,
        created: p.created,
        updated: p.updated,
        deleted: p.deleted,
        areas: topAreas(p.areas),
        first: luandaTime(p.first, period.kind === 'week'),
        last: luandaTime(p.last, period.kind === 'week'),
      }))
      .sort((a, b) => b.total - a.total),
    areas: [...areas.entries()]
      .map(([k, a]) => ({
        area: areaLabel(k),
        ...a,
        total: a.created + a.updated + a.deleted,
      }))
      .sort((a, b) => b.total - a.total),
    customerAreas: [...customerAreas.entries()]
      .map(([k, v]) => ({ area: areaLabel(k), total: v }))
      .sort((a, b) => b.total - a.total),
    sensitive: collapseRows(sensitive).slice(-LIST_LIMIT),
    security: {
      adminLogins: [...adminLogins.entries()]
        .map(([id, e]) => ({
          name: userName(byId.get(id), id),
          role: ROLE_LABELS[byId.get(id)?.role || ''] || '—',
          count: e.count,
          ips: [...e.ips].slice(0, 4).join(', '),
        }))
        .sort((a, b) => b.count - a.count),
      failures: [...failures.values()]
        .map((f) => ({
          email: f.email,
          outcome: f.outcome,
          count: f.count,
          ips: [...f.ips].slice(0, 4).join(', '),
          last: luandaTime(f.last, period.kind === 'week'),
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, LIST_LIMIT),
    },
    detail: collapseRows(detail).slice(0, DETAIL_LIMIT),
    detailTruncated: Math.max(0, collapseRows(detail).length - DETAIL_LIMIT),
    days: [...days.entries()].map(([label, v]) => ({ label, ...v })),
    failedAccess: [...access.entries()]
      .map(([email, a]) => ({
        email,
        attempts: a.attempts,
        locked: a.locked,
        last: luandaTime(a.last, period.kind === 'week'),
      }))
      .sort((a, b) => b.attempts - a.attempts)
      .slice(0, LIST_LIMIT),
  };
}

/* ------------------------------------------------------------------ */
/* Apresentação: formato habitual de relatório de atividade/auditoria  */
/* cabeçalho, 4 indicadores, o que precisa de atenção, atividade por   */
/* pessoa, acessos falhados e, em anexo, o registo detalhado.          */
/* ------------------------------------------------------------------ */

const BRAND: [number, number, number] = [220, 158, 0];
const ATTENTION_IN_EMAIL = 5;
const ATTENTION_IN_PDF = 20;

export function reportTitle(data: ReportData): string {
  return data.period.kind === 'week'
    ? 'Relatório semanal de atividade'
    : 'Relatório diário de atividade';
}

function fullDate(d: Date): string {
  const l = new Date(d.getTime() + LUANDA_OFFSET_MS);
  return `${ddmm(l)}/${l.getUTCFullYear()}`;
}

export function periodText(data: ReportData): string {
  const p = data.period;
  if (p.kind === 'day') return `${p.label}, dia completo`;
  return `De sexta ${fullDate(p.start)}, 21:00, a sexta ${fullDate(
    new Date(p.end.getTime() - 1),
  )}, 21:00`;
}

function generatedAt(now = new Date()): string {
  return `${fullDate(now)} ${luandaTime(now)}`;
}

export function kpis(
  data: ReportData,
): Array<{ label: string; value: number }> {
  const t = data.totals;
  return [
    { label: 'Alterações da equipa', value: t.team },
    { label: 'Pessoas ativas', value: t.teamPeople },
    { label: 'Para verificar', value: t.sensitive },
    { label: 'Logins falhados', value: t.failedLogins },
  ];
}

/** Uma frase simples, para quem não é técnico */
export function summarySentence(data: ReportData): string {
  const t = data.totals;
  const week = data.period.kind === 'week';
  const unit = week ? 'na semana anterior' : 'no dia anterior';
  const parts: string[] = [];
  if (!t.team) {
    parts.push(
      week
        ? 'A equipa não fez alterações nesta semana.'
        : 'A equipa não fez alterações neste dia.',
    );
  } else {
    let s = `A equipa fez ${t.team} ${
      t.team === 1 ? 'alteração' : 'alterações'
    }`;
    if (data.previousTotal !== null) {
      const d = t.team - data.previousTotal;
      s +=
        d === 0
          ? `, tantas como ${unit}`
          : `, ${Math.abs(d)} ${d > 0 ? 'a mais' : 'a menos'} do que ${unit}`;
    }
    parts.push(`${s}.`);
  }
  if (t.sensitive || t.failedLogins) {
    const bits: string[] = [];
    if (t.sensitive)
      bits.push(
        `${t.sensitive} ${
          t.sensitive === 1
            ? 'situação para verificar'
            : 'situações para verificar'
        }`,
      );
    if (t.failedLogins)
      bits.push(
        `${t.failedLogins} ${
          t.failedLogins === 1
            ? 'tentativa de login falhada'
            : 'tentativas de login falhadas'
        }`,
      );
    parts.push(`Há ${bits.join(' e ')}.`);
  } else {
    parts.push('Nada para verificar.');
  }
  return parts.join(' ');
}

/** Mantida para compatibilidade: as frases do resumo */
export function highlights(data: ReportData): string[] {
  return [summarySentence(data)];
}

function peopleRows(data: ReportData): Array<Array<string | number>> {
  const logins = new Map(
    data.security.adminLogins.map((l) => [l.name, l.count]),
  );
  const rows = data.people.map((p) => [
    p.name,
    p.role,
    logins.get(p.name) ?? 0,
    p.total,
    p.areas || '—',
  ]);
  // quem só entrou no painel também aparece
  for (const l of data.security.adminLogins) {
    if (!data.people.some((p) => p.name === l.name))
      rows.push([l.name, l.role, l.count, 0, '—']);
  }
  return rows;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"]/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string),
  );

/** Corpo do email: curto; o relatório completo vai no PDF */
export function renderHtml(data: ReportData): string {
  const cell = (k: { label: string; value: number }) =>
    `<td style="width:25%;padding:10px;border:1px solid #eee;text-align:center"><div style="font-size:22px;font-weight:bold;color:#111827">${
      k.value
    }</div><div style="font-size:12px;color:#6b7280">${esc(
      k.label,
    )}</div></td>`;
  const attention = data.sensitive.slice(0, ATTENTION_IN_EMAIL);
  const more = data.sensitive.length - attention.length;
  const list = attention.length
    ? `<table style="border-collapse:collapse;width:100%;font-size:13px">${attention
        .map(
          (r) =>
            `<tr><td style="padding:6px 8px;border-bottom:1px solid #f0f0f0;white-space:nowrap;color:#6b7280">${esc(
              r.time,
            )}</td><td style="padding:6px 8px;border-bottom:1px solid #f0f0f0">${esc(
              r.who,
            )}</td><td style="padding:6px 8px;border-bottom:1px solid #f0f0f0">${esc(
              r.what,
            )}</td></tr>`,
        )
        .join('')}</table>${
        more > 0
          ? `<p style="font-size:12px;color:#6b7280;margin:6px 0 0">E mais ${more} no PDF.</p>`
          : ''
      }`
    : '<p style="color:#6b7280;margin:4px 0">Nada a assinalar.</p>';
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:640px;margin:0 auto;padding:16px">
<div style="border-top:4px solid #DC9E00;padding-top:12px">
<p style="margin:0;font-size:12px;color:#6b7280">Encontrar</p>
<h1 style="font-size:19px;margin:2px 0">${esc(reportTitle(data))}</h1>
<p style="margin:0 0 14px;color:#6b7280;font-size:13px">${esc(
    periodText(data),
  )}</p>
</div>
<table style="border-collapse:collapse;width:100%;margin:0 0 12px"><tr>${kpis(
    data,
  )
    .map(cell)
    .join('')}</tr></table>
<p style="margin:0 0 16px">${esc(summarySentence(data))}</p>
<h2 style="font-size:15px;margin:0 0 6px">Precisa de atenção</h2>
${list}
<p style="margin:18px 0 0">O relatório completo segue em anexo (PDF).</p>
<p style="color:#9ca3af;font-size:11px;margin-top:20px">Documento interno. Recebe este email por ser administrador ativo do Encontrar.</p>
</body></html>`;
}

/** A letra do PDF (Helvetica, WinAnsi) não tem setas: troca-as antes de desenhar */
function pdfText(v: unknown): string {
  return String(v ?? '')
    .replace(/→/g, '>')
    .replace(/[^\x00-\xFF€–—‘’“”•…«»]/g, '?');
}

export function renderPdf(data: ReportData, logoPng?: Buffer): Buffer {
  const doc = new jsPDF({ compress: true });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const week = data.period.kind === 'week';

  // cabeçalho
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, W, 2.5, 'F');
  if (logoPng) {
    try {
      doc.addImage(
        'data:image/png;base64,' + logoPng.toString('base64'),
        'PNG',
        M,
        9,
        13,
        13,
        undefined,
        'FAST',
      );
    } catch {
      /* sem logo */
    }
  }
  doc.setTextColor(107, 114, 128);
  doc.setFontSize(9);
  doc.text('Encontrar', M + 17, 12);
  doc.setTextColor(17, 24, 39);
  doc.setFontSize(15);
  doc.text(pdfText(reportTitle(data)), M + 17, 18.5);
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  doc.text(pdfText(periodText(data)), M + 17, 23.5);
  doc.text(pdfText(`Gerado em ${generatedAt()}`), W - M, 12, {
    align: 'right',
  });
  doc.setDrawColor(229, 231, 235);
  doc.line(M, 28, W - M, 28);

  // indicadores
  let y = 33;
  const boxW = (W - M * 2 - 9) / 4;
  kpis(data).forEach((k, i) => {
    const x = M + i * (boxW + 3);
    doc.setDrawColor(229, 231, 235);
    doc.setFillColor(250, 250, 250);
    doc.roundedRect(x, y, boxW, 18, 1.5, 1.5, 'FD');
    doc.setTextColor(17, 24, 39);
    doc.setFontSize(16);
    doc.text(String(k.value), x + boxW / 2, y + 8.5, { align: 'center' });
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text(pdfText(k.label), x + boxW / 2, y + 14, { align: 'center' });
  });
  y += 25;
  doc.setFontSize(10);
  doc.setTextColor(31, 41, 55);
  const sentence = doc.splitTextToSize(
    pdfText(summarySentence(data)),
    W - M * 2,
  );
  doc.text(sentence, M, y);
  y += 5 * sentence.length;

  let n = 0;
  const section = (
    title: string,
    head: string[],
    body: Array<Array<string | number>>,
    empty: string,
    widths?: Record<number, number>,
  ) => {
    n++;
    const prev = (doc as any).lastAutoTable?.finalY;
    let startY = (prev && prev > y ? prev : y) + 8;
    if (startY > H - 40) {
      doc.addPage();
      startY = 20;
    }
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    doc.text(pdfText(`${n}. ${title}`), M, startY);
    if (!body.length) {
      doc.setFontSize(9);
      doc.setTextColor(107, 114, 128);
      doc.text(pdfText(empty), M, startY + 6);
      (doc as any).lastAutoTable = { finalY: startY + 7 };
      return;
    }
    autoTable(doc, {
      head: [head.map(pdfText)],
      body: body.map((r) => r.map(pdfText)),
      startY: startY + 2.5,
      theme: 'plain',
      headStyles: {
        fillColor: [253, 246, 227],
        textColor: [17, 24, 39],
        fontStyle: 'bold',
      },
      styles: {
        fontSize: 8.5,
        cellPadding: 1.8,
        overflow: 'linebreak',
        lineColor: [235, 235, 235],
        lineWidth: { bottom: 0.2 } as any,
      },
      columnStyles: widths
        ? Object.fromEntries(
            Object.entries(widths).map(([k, v]) => [k, { cellWidth: v }]),
          )
        : undefined,
      margin: { left: M, right: M, top: 18 },
    });
  };

  const attention = data.sensitive.slice(0, ATTENTION_IN_PDF);
  section(
    'Precisa de atenção',
    ['Quando', 'Quem', 'O que aconteceu'],
    attention.map((r) => [r.time, r.who, r.what]),
    'Nada a assinalar.',
    { 0: week ? 26 : 16, 1: 38 },
  );
  section(
    'Atividade por pessoa',
    ['Pessoa', 'Função', 'Entradas no painel', 'Alterações', 'Onde trabalhou'],
    peopleRows(data),
    'Ninguém da equipa entrou ou fez alterações.',
    { 0: 40, 1: 24, 2: 22, 3: 20 },
  );
  if (week)
    section(
      'Atividade por dia',
      ['Dia', 'Alterações da equipa', 'Logins falhados'],
      data.days.map((d) => [d.label, d.team, d.failed]),
      'Sem atividade.',
    );
  section(
    'Tentativas de login falhadas',
    ['Email usado', 'Tentativas', 'Conta bloqueada', 'Última'],
    data.failedAccess.map((f) => [
      f.email,
      f.attempts,
      f.locked ? 'Sim' : 'Não',
      f.last,
    ]),
    'Nenhuma.',
  );
  section(
    data.detailTruncated
      ? `Anexo: registo detalhado (primeiras ${data.detail.length}; mais ${data.detailTruncated} no admin, em Operações)`
      : 'Anexo: registo detalhado',
    ['Quando', 'Quem', 'O que aconteceu'],
    data.detail.map((r) => [r.time, r.who, r.what]),
    'Sem alterações da equipa.',
    { 0: week ? 26 : 16, 1: 38 },
  );

  // rodapé
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(229, 231, 235);
    doc.line(M, H - 11, W - M, H - 11);
    doc.setFontSize(7.5);
    doc.setTextColor(150);
    doc.text(
      pdfText(
        `Encontrar · ${reportTitle(data)} · Documento interno e confidencial`,
      ),
      M,
      H - 7,
    );
    doc.text(`Página ${i} de ${pages}`, W - M, H - 7, { align: 'right' });
  }
  return Buffer.from(doc.output('arraybuffer'));
}
