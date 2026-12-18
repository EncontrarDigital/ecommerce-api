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
  /** ex.: "17/12/2026" */
  label: string;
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
    adminLogins: Array<{ name: string; count: number; ips: string }>;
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
  return { start, end, label };
}

function luandaTime(ts: Date | string): string {
  const d = new Date(new Date(ts).getTime() + LUANDA_OFFSET_MS);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(
    d.getUTCMinutes(),
  ).padStart(2, '0')}`;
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
  return {
    text: d.text,
    system: d.system,
    priceChanged: d.changes.some(
      (c) => c.label === 'preço' || c.label === 'preço de compra',
    ),
  };
}

function isSensitive(log: ReportLog, priceChanged: boolean): boolean {
  if (log.action === 'delete') return true;
  const area = areaKey(log.entity);
  if (SENSITIVE_AREAS.has(area)) return true;
  return area === 'products' && log.action === 'update' && priceChanged;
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
      time: luandaTime(ts),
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
        first: luandaTime(p.first),
        last: luandaTime(p.last),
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
    sensitive: sensitive.slice(-LIST_LIMIT),
    security: {
      adminLogins: [...adminLogins.entries()]
        .map(([id, e]) => ({
          name: userName(byId.get(id), id),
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
          last: luandaTime(f.last),
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, LIST_LIMIT),
    },
    detail: detail.slice(0, DETAIL_LIMIT),
    detailTruncated: Math.max(0, detail.length - DETAIL_LIMIT),
  };
}

/** Frases do resumo, iguais no email e no PDF */
export function highlights(data: ReportData): string[] {
  const t = data.totals;
  const out: string[] = [];
  if (t.team === 0) {
    out.push('A equipa não fez alterações neste dia.');
  } else {
    let line = `A equipa fez ${t.team} alterações (${t.teamPeople} ${
      t.teamPeople === 1 ? 'pessoa' : 'pessoas'
    }).`;
    if (data.previousTotal !== null) {
      const diff = t.team - data.previousTotal;
      line +=
        diff === 0
          ? ' Igual ao dia anterior.'
          : ` ${diff > 0 ? '+' : ''}${diff} face ao dia anterior (${
              data.previousTotal
            }).`;
    }
    out.push(line);
    const top = data.people[0];
    if (top)
      out.push(
        `Mais ativo: ${top.name}, com ${top.total} alterações (${top.areas}).`,
      );
  }
  if (t.deletes)
    out.push(
      `Atenção: ${t.deletes} ${
        t.deletes === 1 ? 'registo apagado' : 'registos apagados'
      } pela equipa.`,
    );
  if (t.sensitive)
    out.push(
      `${t.sensitive} alterações em áreas sensíveis (utilizadores, pagamentos, definições, preços ou apagados).`,
    );
  if (t.failedLogins)
    out.push(`Segurança: ${t.failedLogins} tentativas de login falhadas.`);
  if (t.customers)
    out.push(
      `Clientes: ${t.customers} operações de ${t.customerPeople} clientes (carrinho, moradas, encomendas...).`,
    );
  return out;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"]/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string),
  );

function htmlTable(
  head: string[],
  rows: Array<Array<string | number>>,
  empty: string,
): string {
  if (!rows.length)
    return `<p style="color:#6b7280;margin:4px 0 16px">${esc(empty)}</p>`;
  const th = head
    .map(
      (h) =>
        `<th style="text-align:left;padding:6px 8px;background:#f3f4f6;border-bottom:1px solid #e5e7eb;font-size:12px">${esc(
          h,
        )}</th>`,
    )
    .join('');
  const tr = rows
    .map(
      (r) =>
        `<tr>${r
          .map(
            (c) =>
              `<td style="padding:6px 8px;border-bottom:1px solid #f0f0f0;font-size:13px;vertical-align:top">${esc(
                c,
              )}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  return `<table style="border-collapse:collapse;width:100%;margin:4px 0 16px">${`<tr>${th}</tr>`}${tr}</table>`;
}

export function renderHtml(data: ReportData): string {
  const h2 = (t: string) =>
    `<h2 style="font-size:15px;margin:20px 0 6px;color:#111827">${esc(t)}</h2>`;
  const list = highlights(data)
    .map((l) => `<li style="margin:4px 0">${esc(l)}</li>`)
    .join('');
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:760px;margin:0 auto;padding:16px">
<h1 style="font-size:19px;margin:0 0 2px">Relatório de operações — ${esc(
    data.period.label,
  )}</h1>
<p style="color:#6b7280;margin:0 0 12px">Encontrar · dia completo, hora de Luanda</p>
<ul style="padding-left:18px;margin:0 0 8px">${list}</ul>
${h2('Equipa')}${htmlTable(
    [
      'Pessoa',
      'Papel',
      'Total',
      'Criou',
      'Alterou',
      'Apagou',
      'Principais áreas',
      'Das',
      'Às',
    ],
    data.people.map((p) => [
      p.name,
      p.role,
      p.total,
      p.created,
      p.updated,
      p.deleted,
      p.areas,
      p.first,
      p.last,
    ]),
    'Sem alterações da equipa.',
  )}
${h2('Por área')}${htmlTable(
    ['Área', 'Criou', 'Alterou', 'Apagou', 'Total'],
    data.areas.map((a) => [a.area, a.created, a.updated, a.deleted, a.total]),
    'Sem alterações.',
  )}
${h2('A verificar')}${htmlTable(
    ['Hora', 'Quem', 'O quê'],
    data.sensitive.map((r) => [r.time, r.who, r.what]),
    'Nada a assinalar.',
  )}
${h2('Acessos ao admin')}${htmlTable(
    ['Pessoa', 'Logins', 'IPs'],
    data.security.adminLogins.map((l) => [l.name, l.count, l.ips]),
    'Sem logins registados.',
  )}
${h2('Logins falhados')}${htmlTable(
    ['Email', 'Motivo', 'Vezes', 'IPs', 'Última'],
    data.security.failures.map((f) => [
      f.email,
      f.outcome,
      f.count,
      f.ips,
      f.last,
    ]),
    'Nenhum.',
  )}
${h2('Atividade de clientes')}${htmlTable(
    ['Área', 'Operações'],
    data.customerAreas.map((a) => [a.area, a.total]),
    'Sem atividade.',
  )}
<p style="color:#6b7280;font-size:12px;margin-top:20px">O PDF em anexo tem o detalhe de cada alteração da equipa. Recebe este email por ser administrador ativo do Encontrar.</p>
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
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  let y = 12;

  if (logoPng) {
    try {
      doc.addImage(
        'data:image/png;base64,' + logoPng.toString('base64'),
        'PNG',
        margin,
        y,
        14,
        14,
        undefined,
        'FAST',
      );
    } catch {
      /* sem logo */
    }
  }
  doc.setFontSize(15);
  doc.setTextColor(17, 24, 39);
  doc.text(`Relatório de operações — ${data.period.label}`, margin + 18, y + 6);
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  doc.text('Encontrar · dia completo, hora de Luanda', margin + 18, y + 11);
  y += 20;

  doc.setFontSize(10);
  doc.setTextColor(31, 41, 55);
  for (const line of highlights(data)) {
    const wrapped = doc.splitTextToSize(
      pdfText(`• ${line}`),
      pageWidth - margin * 2,
    );
    doc.text(wrapped, margin, y);
    y += 5 * wrapped.length;
  }

  const section = (
    title: string,
    head: string[],
    body: Array<Array<string | number>>,
    empty: string,
  ) => {
    const startY = ((doc as any).lastAutoTable?.finalY ?? y) + 8;
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    doc.text(title, margin, startY);
    autoTable(doc, {
      head: [head],
      body: body.length
        ? body.map((r) => r.map(pdfText))
        : [[empty, ...head.slice(1).map(() => '')]],
      startY: startY + 2,
      theme: 'striped',
      headStyles: {
        fillColor: [243, 244, 246],
        textColor: [17, 24, 39],
        fontStyle: 'bold',
      },
      styles: { fontSize: 8, cellPadding: 1.5, overflow: 'linebreak' },
      margin: { left: margin, right: margin },
    });
  };

  section(
    'Equipa',
    [
      'Pessoa',
      'Papel',
      'Total',
      'Criou',
      'Alterou',
      'Apagou',
      'Principais áreas',
      'Das',
      'Às',
    ],
    data.people.map((p) => [
      p.name,
      p.role,
      p.total,
      p.created,
      p.updated,
      p.deleted,
      p.areas,
      p.first,
      p.last,
    ]),
    'Sem alterações da equipa.',
  );
  section(
    'Por área',
    ['Área', 'Criou', 'Alterou', 'Apagou', 'Total'],
    data.areas.map((a) => [a.area, a.created, a.updated, a.deleted, a.total]),
    'Sem alterações.',
  );
  section(
    'A verificar',
    ['Hora', 'Quem', 'O quê'],
    data.sensitive.map((r) => [r.time, r.who, r.what]),
    'Nada a assinalar.',
  );
  section(
    'Acessos ao admin',
    ['Pessoa', 'Logins', 'IPs'],
    data.security.adminLogins.map((l) => [l.name, l.count, l.ips]),
    'Sem logins registados.',
  );
  section(
    'Logins falhados',
    ['Email', 'Motivo', 'Vezes', 'IPs', 'Última'],
    data.security.failures.map((f) => [
      f.email,
      f.outcome,
      f.count,
      f.ips,
      f.last,
    ]),
    'Nenhum.',
  );
  section(
    'Atividade de clientes',
    ['Área', 'Operações'],
    data.customerAreas.map((a) => [a.area, a.total]),
    'Sem atividade.',
  );
  section(
    data.detailTruncated
      ? `Detalhe da equipa (primeiras ${data.detail.length}; mais ${data.detailTruncated} no admin)`
      : 'Detalhe da equipa',
    ['Hora', 'Quem', 'O quê'],
    data.detail.map((r) => [r.time, r.who, r.what]),
    'Sem alterações.',
  );

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text(
      `Página ${i} de ${pages}`,
      pageWidth - margin,
      doc.internal.pageSize.getHeight() - 6,
      { align: 'right' },
    );
  }
  return Buffer.from(doc.output('arraybuffer'));
}
