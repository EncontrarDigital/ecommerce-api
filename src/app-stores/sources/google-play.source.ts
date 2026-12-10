import { Logger } from '@nestjs/common';
import { google } from 'googleapis';
import { BreakdownRow, DailyRow, isoDay, ReviewRow, SourceResult } from './types';

/**
 * Google Play:
 *  - avaliações: Android Publisher API (só devolve a última semana; acumulamos na BD)
 *  - crashes / ANR / utilizadores diários: Play Developer Reporting API
 *  - instalações, desinstalações, países, versões, nota média: CSVs diários no bucket de relatórios
 */
export class GooglePlaySource {
  private readonly logger = new Logger('GooglePlaySource');
  readonly packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'co.ao.encontrar_mobile_app';
  readonly bucket = (process.env.GOOGLE_PLAY_REPORTS_BUCKET || '').replace(/^gs:\/\//, '').replace(/\/.*$/, '');

  static missing(): string[] {
    const m: string[] = [];
    if (!process.env.GOOGLE_PLAY_SERVICE_ACCOUNT) m.push('Service account do Google Play');
    if (!process.env.GOOGLE_PLAY_REPORTS_BUCKET) m.push('Bucket de relatórios da Play');
    return m;
  }

  static configured() {
    return !!process.env.GOOGLE_PLAY_SERVICE_ACCOUNT;
  }

  private auth() {
    const credentials = JSON.parse(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT as string);
    return new google.auth.GoogleAuth({
      credentials,
      scopes: [
        'https://www.googleapis.com/auth/androidpublisher',
        'https://www.googleapis.com/auth/playdeveloperreporting',
        'https://www.googleapis.com/auth/devstorage.read_only',
      ],
    });
  }

  async fetch(days: number): Promise<SourceResult> {
    const auth = this.auth();
    const out: SourceResult = { daily: [], breakdown: [], reviews: [], warnings: [] };
    const byDate = new Map<string, DailyRow>();
    const row = (date: string) => byDate.get(date) ?? byDate.set(date, { date }).get(date)!;

    // 1) Avaliações
    try {
      out.reviews = await this.reviews(auth);
    } catch (e) {
      out.warnings.push('Avaliações: ' + this.msg(e));
    }

    // 2) Saúde (crashes, ANR, utilizadores diários)
    try {
      await this.vitals(auth, days, row);
    } catch (e) {
      out.warnings.push('Crashes/ANR: ' + this.msg(e));
    }

    // 3) Relatórios do bucket
    if (this.bucket) {
      try {
        await this.bucketStats(auth, days, row, out.breakdown, out);
      } catch (e) {
        const st = (e as any)?.response?.status || (e as any)?.code;
        out.warnings.push(
          st === 403
            ? 'Sem acesso aos relatórios de instalações. Na Play Console, a service account precisa de "Ver informações da app e transferir relatórios em massa" (a Google pode demorar até 48 h a aplicar).'
            : 'Relatórios de instalações: ' + this.msg(e),
        );
      }
    } else out.warnings.push('Relatórios de instalações: falta GOOGLE_PLAY_REPORTS_BUCKET');

    out.daily = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const versions = out.reviews.map((r) => r.appVersion).filter(Boolean) as string[];
    out.liveVersion = versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] ?? null;
    return out;
  }

  private msg(e: any) {
    const s = e?.response?.status;
    const m = e?.response?.data?.error?.message || e?.message || String(e);
    return `${s ? s + ' ' : ''}${m}`.slice(0, 300);
  }

  private async reviews(auth: any): Promise<ReviewRow[]> {
    const api = google.androidpublisher({ version: 'v3', auth });
    const out: ReviewRow[] = [];
    let token: string | undefined;
    do {
      const r = await api.reviews.list({ packageName: this.packageName, maxResults: 100, token });
      (r.data.reviews || []).forEach((rv: any) => {
        const u = rv.comments?.find((c: any) => c.userComment)?.userComment;
        const d = rv.comments?.find((c: any) => c.developerComment)?.developerComment;
        if (!u) return;
        out.push({
          externalId: rv.reviewId,
          author: rv.authorName || 'Anónimo',
          rating: u.starRating || 0,
          text: (u.text || '').trim(),
          reviewedAt: new Date(Number(u.lastModified?.seconds || 0) * 1000),
          appVersion: u.appVersionName || null,
          country: u.reviewerLanguage ? String(u.reviewerLanguage).split(/[-_]/)[1] || null : null,
          device: u.deviceMetadata?.productName || u.device || null,
          replyText: d?.text || null,
          replyAt: d?.lastModified?.seconds ? new Date(Number(d.lastModified.seconds) * 1000) : null,
        });
      });
      token = r.data.tokenPagination?.nextPageToken || undefined;
    } while (token);
    return out;
  }

  async reply(reviewId: string, text: string) {
    const api = google.androidpublisher({ version: 'v3', auth: this.auth() });
    const r = await api.reviews.reply({ packageName: this.packageName, reviewId, requestBody: { replyText: text } });
    return { text: r.data.result?.replyText || text, at: new Date() };
  }

  private async vitals(auth: any, days: number, row: (d: string) => DailyRow) {
    const rep = google.playdeveloperreporting({ version: 'v1beta1', auth });
    const tz = { id: 'America/Los_Angeles' };
    const q = async (set: 'crashrate' | 'anrrate', metric: string) => {
      const name = `apps/${this.packageName}/${set === 'crashrate' ? 'crashRateMetricSet' : 'anrRateMetricSet'}`;
      const meta = await (rep.vitals as any)[set].get({ name });
      const fresh = meta.data.freshnessInfo?.freshnesses?.find((f: any) => f.aggregationPeriod === 'DAILY')?.latestEndTime;
      if (!fresh) return [];
      const end = new Date(Date.UTC(fresh.year, fresh.month - 1, fresh.day));
      const start = new Date(end);
      start.setUTCDate(start.getUTCDate() - days);
      const ymd = (d: Date) => ({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), timeZone: tz });
      const r = await (rep.vitals as any)[set].query({
        name,
        requestBody: { timelineSpec: { aggregationPeriod: 'DAILY', startTime: ymd(start), endTime: ymd(end) }, metrics: [metric, 'distinctUsers'], pageSize: 1000 },
      });
      return r.data.rows || [];
    };
    const val = (r: any, m: string) => {
      const x = r.metrics?.find((k: any) => k.metric === m)?.decimalValue?.value;
      return x == null ? null : Number(x);
    };
    const date = (r: any) => `${r.startTime.year}-${String(r.startTime.month).padStart(2, '0')}-${String(r.startTime.day).padStart(2, '0')}`;
    (await q('crashrate', 'userPerceivedCrashRate')).forEach((r: any) => {
      const d = row(date(r));
      d.crashRate = val(r, 'userPerceivedCrashRate');
      d.activeDevices = val(r, 'distinctUsers');
    });
    (await q('anrrate', 'userPerceivedAnrRate')).forEach((r: any) => {
      row(date(r)).anrRate = val(r, 'userPerceivedAnrRate');
    });
  }

  /** Lê um CSV do bucket (a Google publica-os em UTF-16LE). */
  private async csv(storage: any, object: string): Promise<Record<string, string>[] | null> {
    try {
      const r = await storage.objects.get({ bucket: this.bucket, object, alt: 'media' }, { responseType: 'arraybuffer' });
      const buf = Buffer.from(r.data as ArrayBuffer);
      const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le').slice(1) : buf.toString('utf8').replace(/^﻿/, '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (!lines.length) return [];
      const split = (l: string) => l.split(',').map((x) => x.replace(/^"|"$/g, '').trim());
      const head = split(lines[0]);
      return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i], v])));
    } catch (e: any) {
      if (e?.response?.status === 404 || e?.code === 404) return null;
      throw e;
    }
  }

  private async bucketStats(auth: any, days: number, row: (d: string) => DailyRow, breakdown: BreakdownRow[], out: SourceResult) {
    const storage = google.storage({ version: 'v1', auth });
    const since = isoDay(new Date(Date.now() - days * 86400000));
    const months = new Set<string>();
    for (let i = 0; i <= days; i += 1) {
      const d = new Date(Date.now() - i * 86400000);
      months.add(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    const n = (v?: string) => (v == null || v === '' ? null : Number(v));
    let latestVersionDate = '';
    for (const m of months) {
      const base = `stats/installs/installs_${this.packageName}_${m}`;
      (await this.csv(storage, `${base}_overview.csv`))?.forEach((r) => {
        if (!r['Date'] || r['Date'] < since) return;
        const d = row(r['Date']);
        d.installs = n(r['Daily Device Installs'] ?? r['Install events']);
        d.uninstalls = n(r['Daily Device Uninstalls'] ?? r['Uninstall events']);
        d.updates = n(r['Daily Device Upgrades'] ?? r['Update events']);
        if (d.activeDevices == null) d.activeDevices = n(r['Active Device Installs']);
      });
      (await this.csv(storage, `${base}_country.csv`))?.forEach((r) => {
        if (!r['Date'] || r['Date'] < since) return;
        const v = n(r['Daily Device Installs'] ?? r['Install events']) || 0;
        if (v) breakdown.push({ date: r['Date'], dimension: 'country_installs', label: r['Country'] || '??', value: v });
      });
      const ver = await this.csv(storage, `${base}_app_version.csv`);
      ver?.forEach((r) => {
        if (!r['Date'] || r['Date'] < since) return;
        const v = n(r['Active Device Installs']) || 0;
        if (v) breakdown.push({ date: r['Date'], dimension: 'version_devices', label: r['App Version Code'] || '?', value: v });
        if (r['Date'] > latestVersionDate) latestVersionDate = r['Date'];
      });
      (await this.csv(storage, `stats/ratings/ratings_${this.packageName}_${m}_overview.csv`))?.forEach((r) => {
        if (!r['Date'] || r['Date'] < since) return;
        const total = n(r['Total Average Rating']);
        if (total) row(r['Date']).avgRating = total;
      });
    }
    if (!months.size) out.warnings.push('Sem relatórios no período');
  }
}
