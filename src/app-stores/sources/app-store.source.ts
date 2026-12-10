import { Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { BreakdownRow, daysAgo, DailyRow, isoDay, ReviewRow, SourceResult } from './types';

const API = 'https://api.appstoreconnect.apple.com';

/** Tipos de produto nos relatórios de vendas da Apple. */
const DOWNLOAD_TYPES = new Set(['1', '1F', '1T', 'F1']);
const UPDATE_TYPES = new Set(['7', '7F', '7T', 'F7']);

const STATE_PT: Record<string, string> = {
  READY_FOR_SALE: 'Em produção',
  READY_FOR_DISTRIBUTION: 'Em produção',
  WAITING_FOR_REVIEW: 'À espera de revisão',
  IN_REVIEW: 'Em revisão',
  REJECTED: 'Rejeitada',
  METADATA_REJECTED: 'Metadados rejeitados',
  DEVELOPER_REJECTED: 'Retirada pelo programador',
  PENDING_DEVELOPER_RELEASE: 'Aprovada, por publicar',
  PREPARE_FOR_SUBMISSION: 'Em preparação',
  PROCESSING_FOR_APP_STORE: 'A processar',
  PROCESSING_FOR_DISTRIBUTION: 'A processar',
};

/**
 * App Store Connect API:
 *  - downloads e atualizações por dia e país: relatórios de vendas diários (Sales and Reports)
 *  - avaliações e respostas: customerReviews (Customer Support)
 *  - versão publicada e estado da revisão: appStoreVersions
 */
export class AppStoreSource {
  private readonly logger = new Logger('AppStoreSource');
  private readonly appId = process.env.APP_STORE_APP_ID || '';
  private readonly vendor = process.env.APP_STORE_VENDOR_NUMBER || '';

  static missing(): string[] {
    const m: string[] = [];
    if (!process.env.APP_STORE_PRIVATE_KEY || !process.env.APP_STORE_KEY_ID || !process.env.APP_STORE_ISSUER_ID) m.push('Chave da App Store Connect API (.p8)');
    if (!process.env.APP_STORE_APP_ID || !/^\d+$/.test(process.env.APP_STORE_APP_ID)) m.push('Apple ID da app');
    if (!process.env.APP_STORE_VENDOR_NUMBER) m.push('Vendor Number');
    return m;
  }

  static configured() {
    return AppStoreSource.missing().length === 0;
  }

  private token() {
    const key = (process.env.APP_STORE_PRIVATE_KEY as string).replace(/\\n/g, '\n');
    const b = (o: any) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const data = `${b({ alg: 'ES256', kid: process.env.APP_STORE_KEY_ID, typ: 'JWT' })}.${b({ iss: process.env.APP_STORE_ISSUER_ID, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' })}`;
    const sig = crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return `${data}.${sig}`;
  }

  private async call(path: string, init: RequestInit = {}, raw = false): Promise<any> {
    const r = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
    if (raw) return r;
    const t = await r.text();
    if (!r.ok) {
      let detail = t.slice(0, 200);
      try {
        const e = JSON.parse(t).errors?.[0];
        detail = `${e.code}: ${e.detail || e.title}`;
      } catch {}
      throw new Error(`${r.status} ${detail}`);
    }
    return t ? JSON.parse(t) : {};
  }

  async fetch(days: number, knownDates: Set<string>): Promise<SourceResult> {
    const out: SourceResult = { daily: [], breakdown: [], reviews: [], warnings: [] };
    try {
      await this.versions(out);
    } catch (e: any) {
      out.warnings.push('Versões: ' + e.message);
      if (/^(401|403)/.test(e.message)) throw e; // credenciais/acordos: não vale a pena continuar
    }
    try {
      out.reviews = await this.reviews();
    } catch (e: any) {
      out.warnings.push('Avaliações: ' + e.message);
    }
    try {
      await this.sales(days, knownDates, out.daily, out.breakdown);
    } catch (e: any) {
      out.warnings.push('Downloads: ' + e.message);
    }
    return out;
  }

  private async versions(out: SourceResult) {
    const r = await this.call(`/v1/apps/${this.appId}/appStoreVersions?limit=10&fields[appStoreVersions]=versionString,appStoreState,platform,createdDate`);
    const list = (r.data || []).filter((v: any) => v.attributes.platform === 'IOS');
    const live = list.find((v: any) => ['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION'].includes(v.attributes.appStoreState));
    const latest = list[0];
    out.liveVersion = live?.attributes.versionString ?? null;
    if (latest && latest !== live) out.releaseState = `${latest.attributes.versionString}: ${STATE_PT[latest.attributes.appStoreState] ?? latest.attributes.appStoreState}`;
    else out.releaseState = live ? 'Em produção' : null;
  }

  private async reviews(): Promise<ReviewRow[]> {
    const out: ReviewRow[] = [];
    let next: string | null = `/v1/apps/${this.appId}/customerReviews?limit=200&sort=-createdDate&include=response`;
    let pages = 0;
    while (next && pages < 10) {
      const r = await this.call(next);
      const responses = new Map<string, any>((r.included || []).filter((x: any) => x.type === 'customerReviewResponses').map((x: any) => [x.id, x]));
      (r.data || []).forEach((rv: any) => {
        const a = rv.attributes;
        const resp = responses.get(rv.relationships?.response?.data?.id);
        out.push({
          externalId: rv.id,
          author: a.reviewerNickname || 'Anónimo',
          rating: a.rating,
          title: a.title || null,
          text: (a.body || '').trim(),
          reviewedAt: new Date(a.createdDate),
          country: a.territory || null,
          replyText: resp?.attributes?.responseBody || null,
          replyAt: resp?.attributes?.lastModifiedDate ? new Date(resp.attributes.lastModifiedDate) : null,
        });
      });
      next = r.links?.next ? String(r.links.next).replace(API, '') : null;
      pages += 1;
    }
    return out;
  }

  async reply(reviewId: string, text: string) {
    const r = await this.call('/v1/customerReviewResponses', {
      method: 'POST',
      body: JSON.stringify({ data: { type: 'customerReviewResponses', attributes: { responseBody: text }, relationships: { review: { data: { type: 'customerReviews', id: reviewId } } } } }),
    });
    return { text: r.data?.attributes?.responseBody || text, at: new Date(r.data?.attributes?.lastModifiedDate || Date.now()) };
  }

  /** Um relatório por dia. Os dias já guardados (exceto os 3 mais recentes) não se voltam a pedir. */
  private async sales(days: number, known: Set<string>, daily: DailyRow[], breakdown: BreakdownRow[]) {
    const recent = new Set([1, 2, 3].map((i) => isoDay(daysAgo(i))));
    let fetched = 0;
    for (let i = 1; i <= days; i += 1) {
      const date = isoDay(daysAgo(i));
      if (known.has(date) && !recent.has(date)) continue;
      const q = `filter[frequency]=DAILY&filter[reportType]=SALES&filter[reportSubType]=SUMMARY&filter[vendorNumber]=${this.vendor}&filter[reportDate]=${date}&filter[version]=1_0`;
      const r: Response = await this.call(`/v1/salesReports?${q}`, { headers: { Accept: 'application/a-gzip' } }, true);
      if (r.status === 404) {
        // sem vendas/downloads nesse dia, ou relatório ainda não publicado (os 2 últimos dias)
        if (i > 2) daily.push({ date, installs: 0, updates: 0 });
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
      const tsv = zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8');
      const [head, ...lines] = tsv.split('\n').filter((l) => l.trim());
      const cols = head.split('\t');
      const ix = (n: string) => cols.indexOf(n);
      let installs = 0;
      let updates = 0;
      const byCountry = new Map<string, number>();
      lines.forEach((l) => {
        const c = l.split('\t');
        if (c[ix('Apple Identifier')] !== this.appId) return;
        const type = c[ix('Product Type Identifier')];
        const units = Number(c[ix('Units')] || 0);
        if (DOWNLOAD_TYPES.has(type)) {
          installs += units;
          const cc = c[ix('Country Code')] || '??';
          byCountry.set(cc, (byCountry.get(cc) || 0) + units);
        } else if (UPDATE_TYPES.has(type)) updates += units;
      });
      daily.push({ date, installs, updates });
      byCountry.forEach((value, label) => breakdown.push({ date, dimension: 'country_installs', label, value }));
      fetched += 1;
      if (fetched % 20 === 0) await new Promise((res) => setTimeout(res, 1000)); // limite de pedidos da Apple
    }
  }
}
