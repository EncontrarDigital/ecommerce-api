import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { PermissionsService } from '../permissions/permissions.service';
import { isSuperAdmin } from '../super-admin/super-admin';
import { buildDrafts, commitsFromText, parseSources, RawCommit, versionGte } from './release-notes.generator';

export type NoteStatus = 'draft' | 'published' | 'archived';
const PLATFORMS = ['web', 'android', 'ios', 'partner', 'admin'];
const KINDS = ['new', 'improved', 'fixed'];
const AUDIENCES = ['customer', 'partner', 'team'];

export interface NoteItemInput {
  kind?: string;
  text?: string;
  audience?: string;
  permission?: string | null;
}
export interface NoteInput {
  title?: string;
  version?: string | null;
  platforms?: string[];
  showOnOpen?: boolean;
  items?: NoteItemInput[];
}

type Viewer = { id?: number; role?: string; email?: string | null } | null | undefined;

@Injectable()
export class ReleaseNotesService {
  private readonly log = new Logger(ReleaseNotesService.name);

  constructor(private readonly db: DataSource, private readonly perms: PermissionsService) {}

  // ---------- gestão (super admin) ----------

  async list() {
    const notes = await this.db.query(
      `SELECT n.*, (SELECT count(*)::int FROM release_note_views v WHERE v.note_id = n.id) AS views,
              (SELECT count(*)::int FROM release_note_items i WHERE i.note_id = n.id) AS item_count
         FROM release_notes n WHERE n.status <> 'archived' ORDER BY coalesce(n.published_at, n.created_at) DESC LIMIT 200`,
    );
    return notes.map((n: any) => this.toDto(n, []));
  }

  async get(id: number) {
    const [n] = await this.db.query(`SELECT * FROM release_notes WHERE id = $1`, [id]);
    if (!n) throw new NotFoundException(['not found']);
    const items = await this.db.query(`SELECT * FROM release_note_items WHERE note_id = $1 ORDER BY position, id`, [id]);
    return this.toDto(n, items);
  }

  async create(input: NoteInput, userId?: number, source = 'manual', commits: any = null) {
    const n = this.clean(input);
    const [row] = await this.db.query(
      `INSERT INTO release_notes (title, version, platforms, show_on_open, source, commits, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [n.title, n.version, n.platforms, n.showOnOpen, source, commits ? JSON.stringify(commits) : null, userId ?? null],
    );
    await this.saveItems(row.id, n.items);
    return this.get(row.id);
  }

  async update(id: number, input: NoteInput) {
    const cur = await this.get(id);
    const n = this.clean({ ...cur, ...input, items: input.items ?? cur.items });
    await this.db.query(
      `UPDATE release_notes SET title=$2, version=$3, platforms=$4, show_on_open=$5, updated_at=now() WHERE id=$1`,
      [id, n.title, n.version, n.platforms, n.showOnOpen],
    );
    if (input.items) await this.saveItems(id, n.items);
    return this.get(id);
  }

  async setStatus(id: number, status: NoteStatus) {
    const cur = await this.get(id);
    if (status === 'published' && !cur.items.length) throw new BadRequestException(['A nota não tem linhas']);
    if (status === 'published' && !cur.platforms.length) throw new BadRequestException(['Escolhe pelo menos uma plataforma']);
    await this.db.query(
      `UPDATE release_notes SET status=$2::varchar, updated_at=now(), published_at = CASE WHEN $2::varchar = 'published' THEN coalesce(published_at, now()) ELSE published_at END WHERE id=$1`,
      [id, status],
    );
    return this.get(id);
  }

  /** Rascunhos gerados ficam arquivados (para o gerador não os voltar a criar); os manuais são apagados */
  async remove(id: number) {
    await this.db.query(`UPDATE release_notes SET status = 'archived', updated_at = now() WHERE id = $1 AND source = 'commits'`, [id]);
    await this.db.query(`DELETE FROM release_notes WHERE id = $1 AND source <> 'commits'`, [id]);
    return { ok: true };
  }

  /** Áreas que uma linha da equipa pode exigir (prefixos do catálogo de permissões) */
  async areas() {
    const cat = await this.perms.catalogWithLocks();
    const map = new Map<string, { key: string; label: string; locked: boolean }>();
    for (const c of cat) {
      const key = c.key.startsWith('Core.') ? c.key : c.key.split('.')[0];
      const label = c.key.startsWith('Core.') ? `${c.area} · ${c.label}` : c.area;
      const prev = map.get(key);
      map.set(key, { key, label, locked: (prev ? prev.locked : true) && c.locked });
    }
    return [...map.values()].filter((a) => !a.key.startsWith('Core.')).sort((a, b) => a.label.localeCompare(b.label));
  }

  // ---------- gerador (sem IA) ----------

  /** Junta os commits desde a última geração e cria um rascunho por público. */
  async generate(opts: { since?: string; text?: string; repoKey?: string }, userId?: number) {
    let commits: RawCommit[];
    let since: string | null = null;
    if (opts.text && opts.text.trim()) {
      commits = commitsFromText(opts.text, opts.repoKey || 'api');
    } else {
      since = opts.since || (await this.lastGeneratedAt());
      commits = await this.fetchCommits(since);
    }
    const drafts = buildDrafts(commits);
    const created = [];
    for (const d of drafts) {
      created.push(
        await this.create(
          {
            title: d.title,
            platforms: d.platforms,
            showOnOpen: true,
            items: d.lines.map((l) => ({ kind: l.kind, text: l.text, audience: l.audience, permission: l.permission })),
          },
          userId,
          'commits',
          { since, count: commits.length, used: d.lines.map((l) => `${l.repoKey}@${l.sha.slice(0, 7)}`) },
        ),
      );
    }
    return { commits: commits.length, drafts: created };
  }

  /** Desde a última geração automática (ou 7 dias, na primeira vez) */
  private async lastGeneratedAt(): Promise<string> {
    const [r] = await this.db.query(`SELECT max(created_at) AS at FROM release_notes WHERE source = 'commits'`);
    return r?.at ? new Date(r.at).toISOString() : new Date(Date.now() - 7 * 86400_000).toISOString();
  }

  private async fetchCommits(since: string): Promise<RawCommit[]> {
    const token = process.env.RELEASE_NOTES_GITHUB_TOKEN || process.env.GITHUB_TOKEN;
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'encontrar-release-notes' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const out: RawCommit[] = [];
    const errors: string[] = [];
    for (const s of parseSources(process.env.RELEASE_NOTES_REPOS)) {
      const url = `https://api.github.com/repos/${s.repo}/commits?sha=${encodeURIComponent(s.branch)}&since=${encodeURIComponent(since)}&per_page=100`;
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
        if (!res.ok) {
          errors.push(`${s.key}: ${res.status}`);
          continue;
        }
        const list: any[] = await res.json();
        for (const c of list) {
          if ((c.parents?.length || 0) > 1) continue; // merges
          out.push({ repoKey: s.key, sha: c.sha, message: c.commit?.message || '', date: c.commit?.committer?.date || since });
        }
      } catch (e: any) {
        errors.push(`${s.key}: ${e?.message || 'erro'}`);
      }
    }
    if (errors.length) this.log.warn(`Notas de versão: repositórios sem leitura (${errors.join(', ')})${token ? '' : ' — falta RELEASE_NOTES_GITHUB_TOKEN'}`);
    if (!out.length && errors.length) {
      throw new BadRequestException([
        token ? `Não consegui ler os commits (${errors.join(', ')})` : 'Falta o token do GitHub (RELEASE_NOTES_GITHUB_TOKEN). Podes colar os commits em alternativa.',
      ]);
    }
    return out;
  }

  /** De hora a hora: se entrou algo novo em produção e não há rascunho por rever, cria-o. */
  @Cron('17 * * * *', { name: 'release-notes-auto' })
  async autoGenerate() {
    if (process.env.RELEASE_NOTES_AUTO !== 'true') return;
    try {
      const [pending] = await this.db.query(`SELECT 1 FROM release_notes WHERE status = 'draft' AND source = 'commits' LIMIT 1`);
      if (pending) return;
      const r = await this.generate({});
      if (r.drafts.length) this.log.log(`Notas de versão: ${r.drafts.length} rascunho(s) a partir de ${r.commits} commits`);
    } catch (e: any) {
      this.log.warn(`Notas de versão automáticas falharam: ${e?.message}`);
    }
  }

  // ---------- consumo (admin, site, apps) ----------

  /** Notas publicadas para esta plataforma, só com as linhas que esta pessoa pode ver. */
  async feed(viewer: Viewer, platform: string, version?: string, limit = 30) {
    if (!PLATFORMS.includes(platform)) throw new BadRequestException(['plataforma inválida']);
    const audience = platform === 'admin' ? 'team' : platform === 'partner' ? 'partner' : 'customer';
    if (audience === 'team' && !viewer?.id) return [];
    const notes = await this.db.query(
      `SELECT * FROM release_notes WHERE status = 'published' AND $1::text = ANY(platforms) ORDER BY published_at DESC LIMIT $2`,
      [platform, limit],
    );
    if (!notes.length) return [];
    const items = await this.db.query(
      `SELECT * FROM release_note_items WHERE note_id = ANY($1) AND audience = $2 ORDER BY position, id`,
      [notes.map((n: any) => n.id), audience],
    );
    const sa = isSuperAdmin(viewer as any);
    const effective = audience === 'team' && !sa && viewer ? new Set(await this.perms.effective(viewer)) : null;
    const canSee = (perm: string | null) => {
      if (audience !== 'team' || sa) return true;
      if (!perm) return false; // sem permissão escolhida = só o super admin
      for (const k of effective || []) if (k === perm || k.startsWith(perm + '.')) return true;
      return false;
    };
    const out = [];
    for (const n of notes) {
      if (version && n.version && (platform === 'android' || platform === 'ios' || platform === 'partner') && !versionGte(version, n.version)) continue;
      const mine = items.filter((i: any) => i.note_id === n.id && canSee(i.permission));
      if (mine.length) out.push(this.toPublic(n, mine));
    }
    return out;
  }

  /** A nota mais recente por ver (abre sozinha uma vez). As mais antigas ficam só em "Novidades". */
  async pending(viewer: Viewer, platform: string, version?: string, device?: string) {
    const who = this.viewerKey(viewer, device);
    if (!who) return null;
    const feed = await this.feed(viewer, platform, version, 10);
    const first = feed.find((n: any) => n.showOnOpen);
    if (!first) return null;
    const [seen] = await this.db.query(`SELECT 1 FROM release_note_views WHERE note_id = $1 AND viewer = $2`, [first.id, who]);
    return seen ? null : first;
  }

  async markSeen(viewer: Viewer, id: number, device?: string) {
    const who = this.viewerKey(viewer, device);
    if (!who) throw new BadRequestException(['sem identificação']);
    await this.db.query(
      `INSERT INTO release_note_views (note_id, viewer) SELECT id, $2::varchar FROM release_notes WHERE id = $1 AND status = 'published' ON CONFLICT DO NOTHING`,
      [id, who],
    );
    return { ok: true };
  }

  private viewerKey(viewer: Viewer, device?: string): string | null {
    if (viewer?.id) return `user:${viewer.id}`;
    const d = (device || '').trim();
    return /^[\w-]{8,100}$/.test(d) ? `device:${d}` : null;
  }

  // ---------- auxiliares ----------

  private clean(input: NoteInput) {
    const title = String(input.title || '').trim().slice(0, 160);
    if (!title) throw new BadRequestException(['Falta o título']);
    const version = input.version ? String(input.version).trim().slice(0, 32) || null : null;
    const platforms = [...new Set((input.platforms || []).filter((p) => PLATFORMS.includes(p)))];
    const items = (input.items || [])
      .map((i) => ({
        kind: KINDS.includes(String(i.kind)) ? String(i.kind) : 'new',
        text: String(i.text || '').trim().slice(0, 400),
        audience: AUDIENCES.includes(String(i.audience)) ? String(i.audience) : 'team',
        permission: i.permission ? String(i.permission).trim().slice(0, 160) || null : null,
      }))
      .filter((i) => i.text);
    return { title, version, platforms, showOnOpen: input.showOnOpen !== false, items };
  }

  private async saveItems(noteId: number, items: { kind: string; text: string; audience: string; permission: string | null }[]) {
    await this.db.query(`DELETE FROM release_note_items WHERE note_id = $1`, [noteId]);
    let pos = 0;
    for (const i of items) {
      await this.db.query(
        `INSERT INTO release_note_items (note_id, kind, text, audience, permission, position) VALUES ($1,$2,$3,$4,$5,$6)`,
        [noteId, i.kind, i.text, i.audience, i.audience === 'team' ? i.permission : null, pos++],
      );
    }
  }

  private toDto(n: any, items: any[]) {
    return {
      id: n.id,
      title: n.title,
      version: n.version,
      platforms: n.platforms || [],
      status: n.status as NoteStatus,
      showOnOpen: n.show_on_open,
      source: n.source,
      commits: n.commits,
      createdAt: n.created_at,
      updatedAt: n.updated_at,
      publishedAt: n.published_at,
      views: n.views ?? undefined,
      itemCount: n.item_count ?? items.length,
      items: items.map((i) => ({ id: i.id, kind: i.kind, text: i.text, audience: i.audience, permission: i.permission })),
    };
  }

  private toPublic(n: any, items: any[]) {
    return {
      id: n.id,
      title: n.title,
      version: n.version,
      showOnOpen: n.show_on_open,
      publishedAt: n.published_at,
      items: items.map((i) => ({ kind: i.kind, text: i.text })),
    };
  }
}
