/**
 * Frases legíveis para o registo de operações.
 * Cópia de admin/src/app/operations/log-describe.ts (manter as duas iguais),
 * para o relatório por email dizer o mesmo que o ecrã Operações do admin.
 */
const ORDER_STATUS: Record<string, string> = {
  pending: 'Pendente',
  open: 'Em aberto',
  delivered: 'Entregue',
  confirmed: 'Confirmada',
  cancelled: 'Cancelada',
  failed: 'Falhou',
  refunded: 'Reembolsada',
};

function orderStatus(status: string | null | undefined): { label: string } {
  const s = (status || '').toLowerCase();
  return { label: ORDER_STATUS[s] ?? (status || '—') };
}

/** Nome dos campos em português (para "o que mudou"). */
export const FIELD_LABELS: Record<string, string> = {
  name: 'nome',
  name_en: 'nome (EN)',
  description: 'descrição',
  description_en: 'descrição (EN)',
  price: 'preço',
  purchasePrice: 'preço de compra',
  stock: 'stock',
  visible: 'visibilidade',
  unit: 'unidade',
  minimumOrderQuantity: 'quantidade mínima',
  photosOrder: 'ordem das fotos',
  comission: 'comissão',
  status: 'estado',
  email: 'email',
  firstName: 'primeiro nome',
  lastName: 'último nome',
  role: 'perfil',
  value: 'valor',
  discount: 'desconto',
  startDate: 'início',
  endDate: 'fim',
  isActive: 'ativa',
  slug: 'endereço (slug)',
  question: 'pergunta',
  answer: 'resposta',
  message: 'mensagem',
  shopName: 'nome da loja',
  nif: 'NIF',
  alvara: 'alvará',
  contactPhone: 'telefone',
  contactEmail: 'email de contacto',
  address: 'morada',
  city: 'cidade',
  parentAddressId: 'zona-mãe',
  seo_slug: 'SEO',
  groups: 'grupos',
  ids: 'ordem',
  valueType: 'tipo de valor',
  productId: 'produto',
  // só na API por agora (passar também para o admin)
  enabledWeb: 'ativo no website',
  enabledApp: 'ativo na app',
  commissionPct: 'margem (%)',
  categoryIds: 'categorias',
  hours: 'horário',
  recalculate: 'recalcular',
};

const ROLE_PT: Record<string, string> = {
  admin: 'Admin',
  manager: 'Manager',
  sales: 'Sales',
  customer: 'Cliente',
  disabled: 'Desativada',
};

export interface LogDescription {
  /** Frase legível para a equipa. */
  text: string;
  /** Ação automática do sistema (ex.: registar o browser para notificações). */
  system: boolean;
  /** Campos alterados, já traduzidos. */
  changes: { label: string; value: string }[];
}

function fmt(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (k === 'role') return ROLE_PT[String(v)] ?? String(v);
  if (k === 'status') return orderStatus(String(v)).label;
  if (k === 'visible') return v ? 'visível' : 'oculto';
  if ((k === 'price' || k === 'purchasePrice') && !isNaN(Number(v)))
    return `${Number(v).toLocaleString('pt-PT')} Kz`;
  if ((k === 'startDate' || k === 'endDate') && typeof v === 'string')
    return v.slice(0, 10).split('-').reverse().join('/');
  if (k === 'photosOrder') return 'reordenada';
  if (typeof v === 'object')
    return Array.isArray(v) ? `${v.length} itens` : 'alterado';
  const s = String(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}

/** Igualdade "de negócio" (ex.: 5 e "5.00", datas com e sem hora). */
function same(k: string, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined)
    return false;
  if (
    !isNaN(Number(a)) &&
    !isNaN(Number(b)) &&
    typeof a !== 'boolean' &&
    typeof b !== 'boolean'
  )
    return Number(a) === Number(b);
  if (k.endsWith('Date'))
    return String(a).slice(0, 10) === String(b).slice(0, 10);
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Campos enviados. Com details.before (API nova) mostra "antes → depois" e
 * esconde os campos que não mudaram de facto.
 */
function changesOf(
  body: any,
  before?: any,
): { label: string; value: string }[] {
  if (!body || typeof body !== 'object') return [];
  return Object.entries(body)
    .filter(
      ([k, v]) =>
        v !== '***' &&
        k !== 'password' &&
        !(typeof v === 'object' && v !== null && !Array.isArray(v)),
    )
    .filter(([k, v]) => !(before && k in before && same(k, before[k], v)))
    .map(([k, v]) => ({
      label: FIELD_LABELS[k] ?? k,
      value:
        before && k in before
          ? `${fmt(k, before[k])} → ${fmt(k, v)}`
          : fmt(k, v),
    }));
}

/** Browser e sistema a partir do user-agent (resumo legível) */
function deviceOf(ua?: string): string {
  if (!ua) return '';
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(ua)
    ? 'iOS'
    : /Windows/i.test(ua)
    ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua)
    ? 'macOS'
    : /Linux/i.test(ua)
    ? 'Linux'
    : '';
  const br = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
    ? 'Opera'
    : /Chrome\//.test(ua)
    ? 'Chrome'
    : /Firefox\//.test(ua)
    ? 'Firefox'
    : /Safari\//.test(ua)
    ? 'Safari'
    : /Dart|okhttp/i.test(ua)
    ? 'App'
    : '';
  return [br, os].filter(Boolean).join(' em ');
}

const q = (s: unknown) => (s ? `«${String(s).trim()}»` : '');

/** Transforma um registo técnico numa frase compreensível. */
export function describeLog(l: {
  action: string;
  entity: string;
  entityId?: string;
  details?: any;
  description?: string | null;
  groupCount?: number;
  groupFrom?: string;
  timestamp?: string;
}): LogDescription {
  const a = (l.action || '').toLowerCase();
  const e = (l.entity || '').toLowerCase();
  const body = l.details?.body ?? {};
  const before = l.details?.before;
  // Na eliminação o resultado não traz o nome: usa o resumo guardado antes de apagar.
  const r = {
    ...(before ?? {}),
    ...(typeof l.details?.result === 'object' && l.details?.result
      ? l.details.result
      : {}),
  };
  const id = l.entityId ? `#${l.entityId}` : '';
  const changes = changesOf(body, before);
  const verb =
    a === 'create'
      ? 'Criou'
      : a === 'update'
      ? 'Alterou'
      : a === 'delete'
      ? 'Apagou'
      : a;
  const list = changes.map((c) => `${c.label} → ${c.value}`).join(', ');
  const withChanges = (base: string) =>
    a === 'update' && list ? `${base}: ${list}` : base;

  switch (e) {
    case 'auth': {
      const d = l.details || {};
      const where = [d.ip ? `IP ${d.ip}` : '', deviceOf(d.userAgent)]
        .filter(Boolean)
        .join(' · ');
      const suffix = where ? ` (${where})` : '';
      const who = d.email ? ` ${q(d.email)}` : '';
      if (a === 'log in' || a === 'logged in')
        return {
          text: `Entrou no ${
            d.area === 'store' ? 'website/app' : 'painel'
          }${suffix}`,
          system: false,
          changes: [],
        };
      if (a === 'log out' || a === 'logged out')
        return { text: 'Saiu do painel', system: false, changes: [] };
      if (a === 'login unlocked')
        return {
          text: `Desbloqueou o login${who}`,
          system: false,
          changes: [],
        };
      if (
        (l.groupCount ?? 1) > 1 &&
        (a === 'login failed' || a === 'login blocked')
      ) {
        const hm = (t?: string) =>
          t
            ? new Date(t).toLocaleTimeString('pt-PT', {
                hour: '2-digit',
                minute: '2-digit',
              })
            : '';
        const span =
          l.groupFrom && l.timestamp
            ? ` entre ${hm(l.groupFrom)} e ${hm(l.timestamp)}`
            : '';
        const kind =
          a === 'login blocked'
            ? 'tentativas durante o bloqueio'
            : 'tentativas de login falhadas';
        return {
          text: `${l.groupCount} ${kind}${who}${span}${suffix}`,
          system: false,
          changes: [],
        };
      }
      if (a === 'login failed')
        return {
          text: `Tentativa de login falhada${who}${suffix}`,
          system: false,
          changes: [],
        };
      if (a === 'login locked')
        return {
          text: `Login bloqueado 15 min após 5 tentativas falhadas${who}${suffix}`,
          system: false,
          changes: [],
        };
      if (a === 'login blocked')
        return {
          text: `Tentativa de login durante o bloqueio${who}${suffix}`,
          system: false,
          changes: [],
        };
      if (a === 'session expired')
        return {
          text: `Sessão terminada: duração máxima de 12 h${suffix}`,
          system: true,
          changes: [],
        };
      return {
        text: l.description || `${a} (sessão)`,
        system: false,
        changes: [],
      };
    }
    case 'notifications':
      if (a === 'create' && (body.deviceType || body.token)) {
        return {
          text: `Ativou as notificações neste dispositivo (${
            body.deviceName || body.deviceType || 'browser'
          })`,
          system: true,
          changes: [],
        };
      }
      // DELETE /notifications/token/:token — o admin retira o browser ao sair
      if (a === 'delete' && l.details?.params?.token) {
        return {
          text: 'Desativou as notificações neste dispositivo (ao sair)',
          system: true,
          changes: [],
        };
      }
      if (a === 'update') {
        return {
          text: `Marcou como lida a notificação ${q(r.title) || id}`,
          system: true,
          changes: [],
        };
      }
      return {
        text: `${verb} uma notificação ${q(r.title)}`.trim(),
        system: false,
        changes,
      };
    case 'orders': {
      const num = r.order_number || id;
      // POST /orders/:id/claim e /release (têm id): assumir / largar
      if (a === 'create' && l.entityId && 'claimedAt' in r) {
        return r.claimedAt
          ? { text: `Assumiu a encomenda ${num}`, system: false, changes: [] }
          : { text: `Largou a encomenda ${num}`, system: false, changes: [] };
      }
      if (a === 'create')
        return {
          text: `Criou a encomenda ${num}${
            r.fullName ? ' para ' + r.fullName : ''
          }`,
          system: false,
          changes: [],
        };
      if (a === 'update' && body.status && Object.keys(body).length === 1) {
        const from =
          before?.status && before.status !== body.status
            ? ` de «${orderStatus(before.status).label}»`
            : '';
        return {
          text: `Mudou a encomenda ${num}${from} para «${
            orderStatus(body.status).label
          }»`,
          system: false,
          changes,
        };
      }
      return {
        text: withChanges(`${verb} a encomenda ${num}`),
        system: false,
        changes,
      };
    }
    case 'products': {
      const n = q(r.name) || id;
      if (a === 'update' && body.photosOrder && Object.keys(body).length === 1)
        return {
          text: `Reordenou as fotos do produto ${n}`,
          system: false,
          changes: [],
        };
      if (a === 'update' && !Object.keys(body).length)
        return { text: `Atualizou o produto ${n}`, system: false, changes: [] };
      return {
        text: withChanges(`${verb} o produto ${n}`),
        system: false,
        changes,
      };
    }
    case 'categories':
      if (a === 'create' && body.productId)
        return {
          text: `Adicionou o produto ${
            q(r.name) || '#' + body.productId
          } à categoria ${id}`.trim(),
          system: false,
          changes: [],
        };
      return {
        text: withChanges(
          `${verb} a categoria ${q(r.name) || q(body.name) || id}`,
        ),
        system: false,
        changes,
      };
    case 'users': {
      const who = r.email || body.email || id;
      if (
        a === 'update' &&
        body.role &&
        Object.keys(body).every((k) =>
          ['role', 'email', 'firstName', 'lastName'].includes(k),
        )
      ) {
        const roleChange =
          before?.role && before.role !== body.role
            ? `${ROLE_PT[before.role] ?? before.role} → `
            : '';
        return {
          text: `Alterou o utilizador ${who}: perfil ${roleChange}${
            ROLE_PT[body.role] ?? body.role
          }`,
          system: false,
          changes,
        };
      }
      return {
        text: withChanges(`${verb} o utilizador ${who}`),
        system: false,
        changes,
      };
    }
    case 'promotions': {
      const n = q(r.name || body.name) || id;
      if (a === 'create')
        return {
          text: `Criou a promoção ${n}${
            body.discount ? ` (${Number(body.discount)}%)` : ''
          }`,
          system: false,
          changes,
        };
      if (a === 'update' && body.isActive !== undefined && list)
        return {
          text: `Alterou a promoção ${n}: ${list}`,
          system: false,
          changes,
        };
      return {
        text: withChanges(`${verb} a promoção ${n}`),
        system: false,
        changes,
      };
    }
    case 'address':
      return {
        text: withChanges(
          `${verb} a zona/morada ${q(r.name || body.name) || id}${
            a === 'create' && body.price
              ? ` (entrega ${fmt('price', body.price)})`
              : ''
          }`,
        ),
        system: false,
        changes,
      };
    case 'shops':
      return {
        text: withChanges(
          `${verb} a loja ${q(r.shopName || body.shopName) || id}`,
        ),
        system: false,
        changes,
      };
    case 'settings':
      return {
        text: `Alterou a definição ${q(r.name || r.key) || id}${
          body.value !== undefined ? ` para ${fmt('value', body.value)}` : ''
        }`,
        system: false,
        changes,
      };
    case 'faqs':
      return {
        text: withChanges(
          `${verb} a FAQ ${q(r.question || body.question) || id}`,
        ),
        system: false,
        changes,
      };
    case 'returns':
      return {
        text: body.status
          ? `Mudou a devolução ${id} para ${fmt('status', body.status)}`
          : `${verb} uma devolução ${id}`.trim(),
        system: false,
        changes,
      };
    case 'splash-screens':
      return {
        text:
          a === 'update' && body.ids
            ? 'Reordenou os splash screens'
            : `${verb} um splash screen ${id}`.trim(),
        system: false,
        changes: [],
      };
    case 'banners':
      return {
        text: withChanges(`${verb} o banner ${q(r.title || r.name) || id}`),
        system: false,
        changes,
      };
    case 'attribute-types':
      return {
        text: `${verb} o tipo de atributo ${q(r.name || body.name)}`,
        system: false,
        changes,
      };
    case 'payment-methods':
      return {
        text: withChanges(
          `${verb} o método de pagamento ${q(r.name || body.name) || id}`,
        ),
        system: false,
        changes,
      };
    case 'app-stores':
      return {
        text: `${verb} a configuração das lojas de apps`,
        system: false,
        changes: [],
      };
    case 'payments':
      return {
        text: `Iniciou um pagamento online da encomenda #${
          body.orderId ?? ''
        }`.trim(),
        system: false,
        changes: [],
      };
    case 'chat':
      return { text: 'Enviou uma mensagem no chat', system: true, changes: [] };
    case 'feedback':
      return {
        text: `Enviou feedback ${q(body.subject)}`.trim(),
        system: false,
        changes: [],
      };
    default:
      return {
        text: withChanges(`${verb} ${l.entity || ''} ${id}`.trim()),
        system: false,
        changes,
      };
  }
}
