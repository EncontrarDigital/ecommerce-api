import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { Role } from '../users/models/role.enum';
import { isSuperAdmin } from '../super-admin/super-admin';

const GUARDS_METADATA = '__guards__';
// pelo nome, para não importar o guard (o guard é que usa este serviço)
const hasSuperAdminGuard = (target: any) =>
  ((Reflect.getMetadata(GUARDS_METADATA, target) as any[]) || []).some((g) => g?.name === 'SuperAdminGuard');

export type CatalogEntry = {
  key: string;
  area: string;
  label: string;
  tech: string;
  defaultRoles: string[];
  /** rota protegida também por @SuperAdminOnly: só o super admin a usa, seja qual for a grelha */
  superAdminOnly?: boolean;
};
type Snapshot = {
  at: number;
  /** profileId → permissões */
  profilePerms: Map<number, Set<string>>;
  /** chave do perfil base (admin, manager…) → id */
  profileByKey: Map<string, number>;
  /** userId → profileId (só quem tem perfil próprio) */
  userProfile: Map<number, number>;
  /** userId → (permissão → permitido) */
  overrides: Map<number, Map<string, boolean>>;
  /** bloqueio "só super admin" definido no ecrã (true/false); ausente = segue o código */
  lockOverride: Map<string, boolean>;
};

const TTL_MS = 60_000;

const AREA_LABEL: Record<string, string> = {
  Address: 'Moradas e zonas', Analytics: 'App Analytics', AppStores: 'Lojas de apps (avaliações)', AttributeTypes: 'Atributos de produto',
  Audience: 'Audiência (site e apps)', Auth: 'Contas (desbloqueio)', Banners: 'Banners', Campaigns: 'Campanhas',
  CashoutsAdmin: 'Levantamentos e reembolsos WiPay', Categories: 'Categorias', Categorization: 'Categorizar produtos',
  CategoryPhotos: 'Imagens das categorias', Chat: 'Chatbot', Codes: 'Códigos', Communications: 'Comunicação (email e contactos)',
  Dashboard: 'Dashboard', DeliveryMethods: 'Métodos de entrega', DeliverySettings: 'Entregas', Export: 'Exportar dados',
  Faqs: 'FAQs', ReleaseNotes: 'Notas de versão', Import: 'Importar dados', Notifications: 'Notificações', OperationLog: 'Registo de operações',
  OperationLogsReport: 'Relatório de operações', OrderImport: 'Importar encomendas', Orders: 'Encomendas', Pages: 'Páginas',
  PaymentMethods: 'Métodos de pagamento', PaymentsAdmin: 'Pagamentos online', Permissions: 'Perfis e permissões',
  PlatformStatus: 'Estado da plataforma', ProductApproval: 'Aprovação de produtos', ProductPhotos: 'Fotos de produtos',
  ProductRatingPhotos: 'Fotos das avaliações', ProductRatings: 'Avaliações de produtos', Products: 'Produtos',
  Promotions: 'Promoções', Returns: 'Devoluções', SearchTags: 'Tags de pesquisa', Settings: 'Definições',
  ShopkeeperSales: 'Vendas dos lojistas', ShopPortal: 'A minha loja (lojista)', Shops: 'Lojas', SplashScreens: 'Splash screens',
  Users: 'Utilizadores e clientes', Wishlists: 'Listas de desejos',
};

const VERB: Record<string, string> = { GET: 'Ver', POST: 'Criar', PUT: 'Alterar', PATCH: 'Alterar', DELETE: 'Apagar' };
const WORDS: Record<string, string> = {
  status: 'estado', photos: 'fotos', products: 'produtos', block: 'bloquear', overview: 'resumo', claim: 'assumir',
  release: 'libertar', reorder: 'ordenar', image: 'imagem', toggle: 'ativar/desativar', resolve: 'resolver',
  transactions: 'transações', 'refund-info': 'dados de reembolso', orders: 'encomendas', sales: 'vendas', my: 'minhas',
  unclaimed: 'por assumir', 'by-email': 'por email', approve: 'aprovar', reject: 'rejeitar', count: 'contagem', margin: 'margem',
  icon: 'ícone', reply: 'responder', reviews: 'avaliações', sync: 'sincronizar', import: 'importar', preview: 'pré-visualizar',
  'template-data': 'modelo', attributes: 'atributos', 'missing-photos': 'fotos em falta', 'uncategorized-ids': 'sem categoria',
  'low-stock': 'stock baixo', dashboard: 'painel', customers: 'clientes', team: 'equipa', recipients: 'destinatários',
  report: 'relatório', online: 'online', users: 'utilizadores', session: 'sessão', assign: 'atribuir', suggestions: 'sugestões',
  categories: 'categorias', contacts: 'contactos', tags: 'tags', emails: 'emails', audience: 'audiência', cancel: 'cancelar',
  all: 'todos', 'online-health': 'saúde dos pagamentos online', summary: 'resumo', profiles: 'perfis', permissions: 'permissões',
  catalog: 'catálogo', 'shadow-report': 'relatório do modo sombra', unlock: 'desbloquear', notifyUsersByRole: 'notificar por perfil',
  notifyShopkeepersOnOrder: 'notificar lojistas', config: 'configuração', ratings: 'avaliações', 'review-count': 'por rever',
  withdrawals: 'levantar', refunds: 'reembolsar', cashouts: 'confirmar levantamento', admin: 'administração', test: 'teste',
  'test-operation-logs-report': 'enviar teste', senders: 'remetentes', duplicate: 'duplicar', send: 'enviar', schedule: 'agendar',
};

/** "PATCH /orders/:id/status" → "Alterar · estado"; "GET /orders/:id" → "Ver detalhe" */
function describe(method: string, base: string, sub: string): string {
  const verb = VERB[method] || method;
  const words = sub
    .split('/')
    .filter((w) => w && !w.startsWith(':'))
    .map((w) => WORDS[w] || w.replace(/-/g, ' '));
  if (words.length) return `${verb} · ${words.join(' ')}`;
  const hasId = /:\w+/.test(sub);
  if (method === 'GET') return hasId ? 'Ver detalhe' : 'Ver lista';
  if (method === 'POST') return hasId ? verb : `${verb} novo`;
  return verb;
}

/**
 * Perfis e permissões editáveis no admin (sem deploy).
 * Cada rota protegida por @Roles(...) é uma permissão: chave "Controller.metodo". No arranque, as permissões
 * novas recebem por omissão os perfis que o código já aceitava, por isso nada muda até alguém editar.
 */
@Injectable()
export class PermissionsService implements OnApplicationBootstrap {
  private readonly log = new Logger('Permissões');
  private catalog: CatalogEntry[] = [];
  private snap: Snapshot | null = null;
  private loading: Promise<Snapshot> | null = null;
  /** divergências do modo sombra: chave "perfil|permissão" → contagem */
  readonly divergences = new Map<string, { old: boolean; neu: boolean; count: number; lastAt: string }>();

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
    private readonly db: DataSource,
  ) {}

  get mode(): 'shadow' | 'enforce' {
    return process.env.PERMISSIONS_MODE === 'enforce' ? 'enforce' : 'shadow';
  }

  static keyFor(controller: Function, handler: Function): string {
    return `${controller.name.replace(/Controller$/, '')}.${handler.name}`;
  }

  async onApplicationBootstrap() {
    this.catalog = this.buildCatalog();
    try {
      await this.syncCatalog();
    } catch (e: any) {
      this.log.warn(`Catálogo não sincronizado (migration 12 aplicada?): ${e?.message}`);
    }
  }

  getCatalog(): CatalogEntry[] {
    return this.catalog;
  }

  /** Catálogo da Nest + as permissões que o Core registou na mesma tabela (chaves "Core.…") */
  async fullCatalog(): Promise<CatalogEntry[]> {
    let core: CatalogEntry[] = [];
    try {
      const rows: { key: string; area: string; label: string; default_roles: string }[] = await this.db.query(
        `SELECT key, area, label, default_roles FROM permissions_catalog WHERE key LIKE 'Core.%' ORDER BY label`,
      );
      core = rows.map((r) => ({
        key: r.key,
        area: r.area,
        label: describe(r.label.split(' ')[0], '', r.label.split(' ').slice(1).join(' ').replace(/^\/(api\/)?/, '')),
        tech: `Core ${r.label}`,
        defaultRoles: (r.default_roles || '').split(',').filter(Boolean),
      }));
    } catch {
      /* tabela ainda não existe */
    }
    return [...this.catalog, ...core];
  }

  private buildCatalog(): CatalogEntry[] {
    const out: CatalogEntry[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance;
      const ctrl = wrapper.metatype as Function;
      if (!instance || !ctrl) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '').replace(/^\/|\/$/g, '');
      const proto = Object.getPrototypeOf(instance);
      for (const name of this.scanner.getAllMethodNames(proto)) {
        const handler = proto[name];
        const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [handler, ctrl]);
        if (!roles?.length) continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (method === undefined) continue;
        const sub = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '').replace(/^\/|\/$/g, '');
        const areaKey = ctrl.name.replace(/Controller$/, '');
        out.push({
          key: PermissionsService.keyFor(ctrl, handler),
          area: AREA_LABEL[areaKey] || areaKey,
          label: describe(RequestMethod[method], base, sub),
          tech: `${RequestMethod[method]} /${[base, sub].filter(Boolean).join('/')}`,
          defaultRoles: [...roles].sort(),
          superAdminOnly: hasSuperAdminGuard(ctrl) || hasSuperAdminGuard(handler),
        });
      }
    }
    return out.sort((a, b) => a.area.localeCompare(b.area) || a.label.localeCompare(b.label));
  }

  /** Grava o catálogo e dá às permissões novas os perfis que o código aceitava (só da primeira vez) */
  private async syncCatalog() {
    const known: { key: string; area: string }[] = await this.db.query(`SELECT key, area FROM permissions_catalog`);
    const knownSet = new Set(known.map((k) => k.key));
    // áreas que já existiam: uma rota nova numa área conhecida (ex.: GET /users passou a ter @Roles) não é
    // uma funcionalidade nova e não pode nascer bloqueada — partia o que já funcionava
    const knownAreas = new Set(known.map((k) => k.area));
    // primeira vez da API Nest neste ambiente (as chaves do Core não contam): tudo o que já existe fica libertado
    const firstSync = ![...knownSet].some((k) => !k.startsWith('Core.'));
    let lockedNew = 0;
    const profiles: { id: number; key: string }[] = await this.db.query(`SELECT id, key FROM profiles WHERE builtin`);
    const idByKey = new Map(profiles.map((p) => [p.key, Number(p.id)]));
    let added = 0;
    for (const c of this.catalog) {
      await this.db.query(
        `INSERT INTO permissions_catalog (key, area, label, default_roles, seen_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (key) DO UPDATE SET area = EXCLUDED.area, label = EXCLUDED.label, default_roles = EXCLUDED.default_roles, seen_at = now()`,
        [c.key, c.area, c.label, c.defaultRoles.join(',')],
      );
      if (knownSet.has(c.key)) continue;
      // Funcionalidade nova (o catálogo já existia): nasce bloqueada, só o super admin a vê, até ele a libertar
      // no ecrã. Os perfis recebem já as permissões do código, para valerem no dia em que for libertada.
      // o próprio ecrã de perfis e permissões começa reservado ao super admin (decisão do produto)
      if ((firstSync === false && !knownAreas.has(c.area)) || c.key.startsWith('Permissions.')) {
        await this.db.query(`UPDATE permissions_catalog SET super_admin_only = true WHERE key = $1 AND super_admin_only IS NULL`, [c.key]);
        lockedNew++;
      }
      for (const role of c.defaultRoles) {
        const pid = idByKey.get(role);
        if (pid) {
          await this.db.query(`INSERT INTO profile_permissions (profile_id, permission) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [pid, c.key]);
        }
      }
      added++;
    }
    this.log.log(`Catálogo: ${this.catalog.length} permissões (${added} novas; ${lockedNew} bloqueadas até o super admin libertar)`);
    this.invalidate();
  }

  invalidate() {
    this.snap = null;
  }

  private async get(): Promise<Snapshot> {
    if (this.snap && Date.now() - this.snap.at < TTL_MS) return this.snap;
    if (!this.loading) {
      this.loading = this.load()
        .then((s) => (this.snap = s))
        .finally(() => (this.loading = null));
    }
    return this.loading;
  }

  private async load(): Promise<Snapshot> {
    const locks: { key: string; super_admin_only: boolean }[] = await this.db
      .query(`SELECT key, super_admin_only FROM permissions_catalog WHERE super_admin_only IS NOT NULL`)
      .catch(() => []);
    const [perms, profiles, users, overrides] = await Promise.all([
      this.db.query(`SELECT profile_id, permission FROM profile_permissions`),
      this.db.query(`SELECT id, key FROM profiles`),
      this.db.query(`SELECT id, profile_id FROM users WHERE profile_id IS NOT NULL`),
      this.db.query(`SELECT user_id, permission, allowed FROM user_permission_overrides`),
    ]);
    const profilePerms = new Map<number, Set<string>>();
    for (const r of perms) {
      const id = Number(r.profile_id);
      if (!profilePerms.has(id)) profilePerms.set(id, new Set());
      profilePerms.get(id)!.add(r.permission);
    }
    const ov = new Map<number, Map<string, boolean>>();
    for (const r of overrides) {
      const id = Number(r.user_id);
      if (!ov.has(id)) ov.set(id, new Map());
      ov.get(id)!.set(r.permission, !!r.allowed);
    }
    return {
      at: Date.now(),
      profilePerms,
      profileByKey: new Map(profiles.map((p: any) => [p.key, Number(p.id)])),
      userProfile: new Map(users.map((u: any) => [Number(u.id), Number(u.profile_id)])),
      overrides: ov,
      lockOverride: new Map(locks.map((l) => [l.key, !!l.super_admin_only])),
    };
  }

  /** Só o super admin: o que foi definido no ecrã, senão o que diz o código (@SuperAdminOnly) */
  async isLocked(key: string): Promise<boolean> {
    const s = await this.get();
    const o = s.lockOverride.get(key);
    if (o !== undefined) return o;
    return !!this.catalog.find((c) => c.key === key)?.superAdminOnly;
  }

  async setLock(key: string, locked: boolean | null) {
    // ao tirar o cadeado ninguém fica com acesso: o super admin marca depois, perfil a perfil
    if (locked === false && (await this.isLocked(key))) {
      await this.db.query(`DELETE FROM profile_permissions WHERE permission = $1`, [key]);
      await this.db.query(`DELETE FROM user_permission_overrides WHERE permission = $1 AND allowed = true`, [key]);
    }
    await this.db.query(`UPDATE permissions_catalog SET super_admin_only = $2 WHERE key = $1`, [key, locked]);
    this.invalidate();
  }

  /** Catálogo com o estado do bloqueio já resolvido */
  async catalogWithLocks(): Promise<(CatalogEntry & { locked: boolean })[]> {
    const all = await this.fullCatalog();
    const out: (CatalogEntry & { locked: boolean })[] = [];
    for (const c of all) out.push({ ...c, locked: await this.isLocked(c.key) });
    return out;
  }

  /** Perfil efetivo: o próprio do utilizador ou o perfil de base com a chave do seu role */
  async profileIdOf(user: { id?: number; role?: string }): Promise<number | null> {
    const s = await this.get();
    return (user.id && s.userProfile.get(Number(user.id))) || s.profileByKey.get(String(user.role)) || null;
  }

  async has(user: { id?: number; role?: string; email?: string | null }, permission: string): Promise<boolean> {
    if (isSuperAdmin(user as any)) return true;
    const s = await this.get();
    if (await this.isLocked(permission)) return false;
    const o = user.id ? s.overrides.get(Number(user.id))?.get(permission) : undefined;
    if (o !== undefined) return o;
    const pid = (user.id && s.userProfile.get(Number(user.id))) || s.profileByKey.get(String(user.role));
    return !!pid && !!s.profilePerms.get(pid)?.has(permission);
  }

  /** Todas as permissões efetivas de um utilizador (para o admin mostrar menus e botões) */
  async effective(user: { id?: number; role?: string; email?: string | null }): Promise<string[]> {
    const out: string[] = [];
    for (const c of await this.fullCatalog()) if (await this.has(user, c.key)) out.push(c.key);
    return out;
  }

  recordDivergence(role: string, permission: string, old: boolean, neu: boolean) {
    const k = `${role}|${permission}`;
    const cur = this.divergences.get(k);
    this.divergences.set(k, { old, neu, count: (cur?.count || 0) + 1, lastAt: new Date().toISOString() });
    if (!cur) this.log.warn(`Modo sombra: ${role} em ${permission} → antes ${old ? 'permitido' : 'negado'}, novo ${neu ? 'permitido' : 'negado'}`);
  }
}
