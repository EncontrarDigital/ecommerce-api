/**
 * Gerador de rascunhos de notas de versão a partir dos commits, SEM IA (só regras):
 * - linhas `Nota: <texto>` e `Público: clientes|lojistas|equipa|interno` no commit mandam;
 * - sem elas, usa o prefixo convencional (feat → Novo, fix → Corrigido, perf → Melhorado);
 * - o que é interno (refactor, chore, testes, segurança, deploy…) nunca entra;
 * - a clientes só chegam linhas dos repositórios do website e das apps, ou marcadas `Público: clientes`.
 */

export type Audience = 'customer' | 'partner' | 'team';
export type Kind = 'new' | 'improved' | 'fixed';
export type Platform = 'web' | 'android' | 'ios' | 'partner' | 'admin';

export interface RepoSource {
  /** web | app | partner | admin | api | core */
  key: string;
  /** owner/nome no GitHub */
  repo: string;
  branch: string;
}

export interface RawCommit {
  repoKey: string;
  sha: string;
  message: string;
  date: string;
}

export interface DraftLine {
  kind: Kind;
  text: string;
  audience: Audience;
  permission: string | null;
  repoKey: string;
  sha: string;
}

export interface Draft {
  audience: Audience;
  title: string;
  platforms: Platform[];
  lines: DraftLine[];
}

/** Repositórios por omissão (RELEASE_NOTES_REPOS substitui: "web=owner/repo@branch,api=…") */
export const DEFAULT_SOURCES: RepoSource[] = [
  { key: 'web', repo: 'greciodiogo/encontrar-ecommerce-nextjs', branch: 'master' },
  { key: 'admin', repo: 'greciodiogo/ecommerce-platform-angular-admin-panel-master', branch: 'master' },
  { key: 'api', repo: 'EncontrarDigital/ecommerce-api', branch: 'main' },
  { key: 'core', repo: 'EncontrarDigital/encontrarCore', branch: 'main' },
  { key: 'app', repo: 'greciodiogo/encontrarMobile', branch: 'master' },
  { key: 'partner', repo: 'alfeubena/encontrar-partner-app', branch: 'main' },
];

export function parseSources(env?: string): RepoSource[] {
  if (!env || !env.trim()) return DEFAULT_SOURCES;
  return env
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^(\w+)=([\w.-]+\/[\w.-]+)(?:@([\w./-]+))?$/);
      return m ? { key: m[1], repo: m[2], branch: m[3] || 'main' } : null;
    })
    .filter((x): x is RepoSource => !!x);
}

const DEFAULT_AUDIENCE: Record<string, Audience> = { web: 'customer', app: 'customer', partner: 'partner' };
const PLATFORMS_OF: Record<string, Platform[]> = { web: ['web'], app: ['android', 'ios'], partner: ['partner'] };

const INTERNAL_TYPES = /^(refactor|chore|test|tests|ci|build|docs|style|revert|wip|deps)$/i;
const INTERNAL_SCOPE = /^(seguranca|segurança|security|perms?|permiss(oes|ões)|registo|logs?|deploy|infra|staging|env|ci|tests?|lint|deps|config|migrations?|backup|scripts?|auth)$/i;
const NOISE = /^(wip|ajustes?|update|updates|fix|fixes|teste?s?|minor|tmp|temp|merge|corre(c|ç)(o|õ)es?)\.?$/i;

function audienceOf(value: string): Audience | 'internal' | null {
  const v = value.trim().toLowerCase();
  if (/^(clientes?|customers?|website|site|app)$/.test(v)) return 'customer';
  if (/^(lojistas?|lojas?|partners?|parceiros?)$/.test(v)) return 'partner';
  if (/^(equipa|team|admin|painel|staff)$/.test(v)) return 'team';
  if (/^(interno|internal|nenhum|none)$/.test(v)) return 'internal';
  return null;
}

function sentence(text: string): string {
  let t = text.trim().replace(/\s+/g, ' ').replace(/[.;:,]+$/, '');
  if (!t) return '';
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return t.length > 380 ? t.slice(0, 377) + '…' : t + '.';
}

/** Uma linha de nota a partir de um commit, ou null se não for para ninguém ver */
export function lineFromCommit(c: RawCommit): DraftLine | null {
  const lines = c.message.split(/\r?\n/);
  const subject = (lines[0] || '').trim();
  if (!subject || /^Merge\b/i.test(subject) || /^Revert\b/i.test(subject)) return null;
  const trailer = (re: RegExp) => {
    for (const l of lines.slice(1)) {
      const m = l.match(re);
      if (m) return m[1].trim();
    }
    return null;
  };
  const nota = trailer(/^\s*Nota:\s*(.+)$/i);
  const publico = trailer(/^\s*P[úu]blico:\s*(.+)$/i);
  const permission = trailer(/^\s*Permiss[ãa]o:\s*([\w.\- /]+)$/i);

  const conv = subject.match(/^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/);
  const type = conv ? conv[1].toLowerCase() : '';
  const scope = conv ? conv[2] || '' : '';
  const desc = conv ? conv[3] : subject;

  let audience: Audience | 'internal' | null = publico ? audienceOf(publico) : null;
  if (audience === 'internal') return null;

  if (!nota) {
    if (type && INTERNAL_TYPES.test(type)) return null;
    if (scope && INTERNAL_SCOPE.test(scope)) return null;
    if (NOISE.test(desc.trim()) || desc.trim().length < 12) return null;
  }

  let kind: Kind = 'improved';
  if (type === 'feat' || type === 'feature') kind = 'new';
  else if (type === 'fix' || type === 'hotfix' || type === 'bugfix') kind = 'fixed';

  if (!audience) audience = DEFAULT_AUDIENCE[c.repoKey] || 'team';
  // o painel nunca fala com clientes nem lojistas, mesmo que o commit diga o contrário
  if (c.repoKey === 'admin' && audience !== 'team') audience = 'team';

  const text = sentence(nota || desc);
  if (!text) return null;
  return { kind, text, audience, permission: audience === 'team' ? permission : null, repoKey: c.repoKey, sha: c.sha };
}

const TITLES: Record<Audience, string> = {
  customer: 'Novidades no Encontrar',
  partner: 'Novidades para lojistas',
  team: 'Novidades no painel',
};

/** Agrupa as linhas em rascunhos por público (sem repetidos) */
export function buildDrafts(commits: RawCommit[]): Draft[] {
  const byAudience = new Map<Audience, { lines: DraftLine[]; seen: Set<string>; platforms: Set<Platform> }>();
  const order: Kind[] = ['new', 'improved', 'fixed'];
  for (const c of commits) {
    const l = lineFromCommit(c);
    if (!l) continue;
    let g = byAudience.get(l.audience);
    if (!g) byAudience.set(l.audience, (g = { lines: [], seen: new Set(), platforms: new Set() }));
    if (l.audience === 'team') g.platforms.add('admin');
    else for (const p of PLATFORMS_OF[l.repoKey] || (l.audience === 'partner' ? ['partner'] : ['web', 'android', 'ios'])) g.platforms.add(p as Platform);
    const k = l.text.toLowerCase();
    if (g.seen.has(k)) continue;
    g.seen.add(k);
    g.lines.push(l);
  }
  const out: Draft[] = [];
  for (const a of ['customer', 'partner', 'team'] as Audience[]) {
    const g = byAudience.get(a);
    if (!g || !g.lines.length) continue;
    g.lines.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind));
    out.push({ audience: a, title: TITLES[a], platforms: [...g.platforms], lines: g.lines });
  }
  return out;
}

/** Texto colado (ex.: `git log --format='%H%x09%B%x1e'` ou uma linha por commit) → commits */
export function commitsFromText(text: string, repoKey = 'api'): RawCommit[] {
  const chunks = text.includes('\x1e') ? text.split('\x1e') : text.split(/\r?\n/);
  return chunks
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s, i) => {
      const m = s.match(/^([0-9a-f]{7,40})\s+([\s\S]+)$/i);
      return { repoKey, sha: m ? m[1] : `colado-${i}`, message: m ? m[2] : s, date: new Date().toISOString() };
    });
}

/** Compara versões "2.3.10" > "2.3.9" */
export function versionGte(a: string, b: string): boolean {
  const pa = a.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0;
  }
  return true;
}
