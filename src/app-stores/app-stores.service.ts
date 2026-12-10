import { Inject, Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../redis/redis.constants';
import { AppStoreStatus } from './models/app-store-status.entity';
import { AppStoreDaily } from './models/app-store-daily.entity';
import { AppStoreBreakdown } from './models/app-store-breakdown.entity';
import { AppStoreReview } from './models/app-store-review.entity';
import { GooglePlaySource } from './sources/google-play.source';
import { AppStoreSource } from './sources/app-store.source';
import { isoDay, Platform, SourceResult } from './sources/types';

const LOCK_KEY = 'app-stores:sync';
const LOCK_TTL = 15 * 60;
const SYNC_DAYS = 35;

@Injectable()
export class AppStoresService {
  private readonly logger = new Logger(AppStoresService.name);
  private readonly redisSet: (...a: any[]) => Promise<string | null>;
  private readonly redisDel: (k: string) => Promise<number>;

  constructor(
    @InjectRepository(AppStoreStatus) private status: Repository<AppStoreStatus>,
    @InjectRepository(AppStoreDaily) private daily: Repository<AppStoreDaily>,
    @InjectRepository(AppStoreBreakdown) private breakdown: Repository<AppStoreBreakdown>,
    @InjectRepository(AppStoreReview) private reviewsRepo: Repository<AppStoreReview>,
    @Inject(REDIS_CLIENT) redis: RedisClient,
  ) {
    this.redisSet = promisify(redis.set).bind(redis) as any;
    this.redisDel = promisify(redis.del).bind(redis) as any;
  }

  /* ---------------- Sincronização ---------------- */

  @Cron('30 5 * * *') // 06:30 em Luanda
  async scheduledSync() {
    await this.sync('cron');
  }

  /** Corre numa só réplica (lock no Redis). Devolve false se já estiver a correr. */
  async sync(origin = 'manual'): Promise<boolean> {
    let locked = false;
    try {
      locked = (await this.redisSet(LOCK_KEY, origin, 'EX', LOCK_TTL, 'NX')) === 'OK';
    } catch (e: any) {
      this.logger.warn(`Sem lock no Redis (${e.message}); a sincronizar na mesma`);
      locked = true;
    }
    if (!locked) return false;
    try {
      if (GooglePlaySource.configured()) await this.syncPlatform('android', () => new GooglePlaySource().fetch(SYNC_DAYS));
      if (AppStoreSource.configured()) {
        const known = new Set((await this.daily.find({ where: { platform: 'ios' }, select: ['date'] })).map((d) => String(d.date)));
        // primeira vez: 90 dias de histórico; depois, só o que falta
        await this.syncPlatform('ios', () => new AppStoreSource().fetch(known.size ? SYNC_DAYS : 90, known));
      }
      return true;
    } finally {
      await this.redisDel(LOCK_KEY).catch(() => undefined);
    }
  }

  private async syncPlatform(platform: Platform, run: () => Promise<SourceResult>) {
    const st = (await this.status.findOne({ where: { platform } })) ?? this.status.create({ platform });
    try {
      const r = await run();
      await this.saveDaily(platform, r);
      await this.saveBreakdown(platform, r);
      await this.saveReviews(platform, r);
      st.lastSyncAt = new Date();
      // avisos parciais (a sincronização correu) ficam marcados com 'AVISO:' para o admin os distinguir de falhas
      st.lastError = r.warnings.length ? ('AVISO: ' + r.warnings.join(' · ')).slice(0, 1000) : null;
      if (r.liveVersion !== undefined) st.liveVersion = r.liveVersion;
      if (r.releaseState !== undefined) st.releaseState = r.releaseState;
      this.logger.log(`${platform}: ${r.daily.length} dias, ${r.reviews.length} avaliações${r.warnings.length ? ' · avisos: ' + r.warnings.join(' | ') : ''}`);
    } catch (e: any) {
      st.lastError = String(e?.message || e).slice(0, 1000);
      this.logger.error(`${platform}: sincronização falhou: ${st.lastError}`);
    }
    await this.status.save(st);
  }

  private async saveDaily(platform: Platform, r: SourceResult) {
    if (!r.daily.length) return;
    const existing = new Map(
      (await this.daily.find({ where: { platform, date: In(r.daily.map((d) => d.date)) } })).map((d) => [String(d.date), d]),
    );
    const rows = r.daily.map((d) => {
      const row = existing.get(d.date) ?? this.daily.create({ platform, date: d.date });
      // só substitui o que a fonte trouxe (as várias APIs preenchem colunas diferentes)
      (['installs', 'uninstalls', 'updates', 'activeDevices', 'crashRate', 'anrRate', 'avgRating'] as const).forEach((k) => {
        if (d[k] !== undefined) (row as any)[k] = d[k];
      });
      return row;
    });
    await this.daily.save(rows, { chunk: 200 });
  }

  private async saveBreakdown(platform: Platform, r: SourceResult) {
    if (!r.breakdown.length) return;
    const keys = new Set(r.breakdown.map((b) => `${b.date}|${b.dimension}`));
    for (const k of keys) {
      const [date, dimension] = k.split('|');
      await this.breakdown.delete({ platform, date, dimension });
    }
    const merged = new Map<string, AppStoreBreakdown>();
    r.breakdown.forEach((b) => {
      const id = `${b.date}|${b.dimension}|${b.label}`;
      const cur = merged.get(id) ?? this.breakdown.create({ platform, date: b.date, dimension: b.dimension, label: b.label.slice(0, 80), value: 0 });
      cur.value += b.value;
      merged.set(id, cur);
    });
    await this.breakdown.save([...merged.values()], { chunk: 500 });
  }

  private async saveReviews(platform: Platform, r: SourceResult) {
    if (!r.reviews.length) return;
    await this.reviewsRepo.save(
      r.reviews.map((v) =>
        this.reviewsRepo.create({
          platform,
          externalId: v.externalId,
          author: (v.author || '').slice(0, 120),
          rating: v.rating,
          title: v.title?.slice(0, 300) ?? null,
          text: v.text,
          reviewedAt: v.reviewedAt,
          appVersion: v.appVersion ?? null,
          country: v.country ?? null,
          device: v.device?.slice(0, 120) ?? null,
          replyText: v.replyText ?? null,
          replyAt: v.replyAt ?? null,
        }),
      ),
      { chunk: 200 },
    );
  }

  /* ---------------- Leitura ---------------- */

  async overview(from: string, to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new BadRequestException('Período inválido');
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    const pTo = isoDay(new Date(Date.parse(from) - 86400000));
    const pFrom = isoDay(new Date(Date.parse(from) - days * 86400000));
    const [android, ios] = await Promise.all([this.platformMetrics('android', from, to, pFrom, pTo), this.platformMetrics('ios', from, to, pFrom, pTo)]);
    return { from, to, android, ios };
  }

  private async platformMetrics(platform: Platform, from: string, to: string, pFrom: string, pTo: string) {
    const configured = platform === 'android' ? GooglePlaySource.configured() : AppStoreSource.configured();
    const missing = platform === 'android' ? GooglePlaySource.missing() : AppStoreSource.missing();
    const st = await this.status.findOne({ where: { platform } });
    const status = {
      platform,
      connected: configured,
      missing,
      lastSyncAt: st?.lastSyncAt ?? null,
      lastError: st?.lastError ?? null,
      liveVersion: st?.liveVersion ?? null,
      releaseState: st?.releaseState ?? null,
    };
    if (!configured) return { status, totals: {}, daily: [], countries: [], versions: [] };

    const cur = await this.daily.find({ where: { platform, date: Between(from, to) }, order: { date: 'ASC' } });
    const prev = await this.daily.find({ where: { platform, date: Between(pFrom, pTo) } });
    const reviewStats = await this.reviewsRepo
      .createQueryBuilder('r')
      .select('r.rating', 'rating')
      .addSelect('COUNT(*)', 'n')
      .where('r.platform = :platform', { platform })
      .groupBy('r.rating')
      .getRawMany();
    const ratings: any = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    reviewStats.forEach((x) => (ratings[x.rating] = Number(x.n)));
    const ratingsCount = Object.values(ratings).reduce((a: number, b: any) => a + b, 0) as number;
    const reviewsAvg = ratingsCount ? [1, 2, 3, 4, 5].reduce((a, k) => a + k * ratings[k], 0) / ratingsCount : undefined;

    const countries = await this.breakdown
      .createQueryBuilder('b')
      .select('b.label', 'label')
      .addSelect('SUM(b.value)', 'value')
      .where('b.platform = :platform AND b.dimension = :d AND b.date BETWEEN :from AND :to', { platform, d: 'country_installs', from, to })
      .groupBy('b.label')
      .orderBy('value', 'DESC')
      .limit(15)
      .getRawMany();
    const lastVersionDate = await this.breakdown
      .createQueryBuilder('b')
      .select('MAX(b.date)', 'd')
      .where('b.platform = :platform AND b.dimension = :d AND b.date <= :to', { platform, d: 'version_devices', to })
      .getRawOne();
    const versions = lastVersionDate?.d
      ? await this.breakdown.find({ where: { platform, dimension: 'version_devices', date: lastVersionDate.d }, order: { value: 'DESC' }, take: 10 })
      : [];

    return {
      status,
      totals: this.totals(cur, reviewsAvg, ratingsCount),
      previous: this.totals(prev),
      daily: cur.map((d) => ({ date: String(d.date), installs: d.installs, uninstalls: d.uninstalls, updates: d.updates, activeDevices: d.activeDevices, crashRate: d.crashRate, anrRate: d.anrRate })),
      countries: countries.map((c) => ({ label: c.label, value: Number(c.value) })),
      versions: versions.map((v) => ({ label: v.label, value: v.value })),
      ratings,
    };
  }

  private totals(rows: AppStoreDaily[], reviewsAvg?: number, ratingsCount?: number) {
    const sum = (k: keyof AppStoreDaily) => {
      const v = rows.map((r) => r[k] as number | null).filter((x) => x != null) as number[];
      return v.length ? v.reduce((a, b) => a + b, 0) : undefined;
    };
    const last = (k: keyof AppStoreDaily) => [...rows].reverse().find((r) => r[k] != null)?.[k] as number | undefined;
    // taxas: média ponderada pelos utilizadores do dia (quando há), senão média simples
    const rate = (k: 'crashRate' | 'anrRate') => {
      const v = rows.filter((r) => r[k] != null);
      if (!v.length) return undefined;
      const w = v.reduce((a, r) => a + (r.activeDevices || 0), 0);
      return w ? v.reduce((a, r) => a + (r[k] as number) * (r.activeDevices || 0), 0) / w : v.reduce((a, r) => a + (r[k] as number), 0) / v.length;
    };
    return {
      installs: sum('installs'),
      uninstalls: sum('uninstalls'),
      updates: sum('updates'),
      activeDevices: last('activeDevices'),
      crashRate: rate('crashRate'),
      anrRate: rate('anrRate'),
      avgRating: last('avgRating') ?? reviewsAvg,
      ratingsCount,
    };
  }

  async listReviews(q: { platform?: string; unanswered?: string; rating?: string }) {
    const qb = this.reviewsRepo.createQueryBuilder('r').orderBy('r.reviewed_at', 'DESC').limit(100);
    if (q.platform === 'android' || q.platform === 'ios') qb.andWhere('r.platform = :p', { p: q.platform });
    if (q.unanswered === 'true') qb.andWhere('r.reply_text IS NULL');
    if (q.rating && /^[1-5]$/.test(q.rating)) qb.andWhere('r.rating = :rt', { rt: Number(q.rating) });
    return (await qb.getMany()).map((r) => this.reviewDto(r));
  }

  private reviewDto(r: AppStoreReview) {
    return {
      id: r.externalId,
      platform: r.platform,
      author: r.author,
      rating: r.rating,
      title: r.title,
      text: r.text,
      date: r.reviewedAt,
      appVersion: r.appVersion,
      country: r.country,
      device: r.device,
      reply: r.replyText ? { text: r.replyText, date: r.replyAt } : null,
    };
  }

  async reply(platform: string, id: string, text: string) {
    const body = (text || '').trim();
    const limit = platform === 'android' ? 350 : 5970;
    if (!body || body.length > limit) throw new BadRequestException(`A resposta tem de ter entre 1 e ${limit} caracteres`);
    const r = await this.reviewsRepo.findOne({ where: { platform: platform as Platform, externalId: id } });
    if (!r) throw new NotFoundException('Avaliação não encontrada');
    const res = platform === 'android' ? await new GooglePlaySource().reply(id, body) : await new AppStoreSource().reply(id, body);
    r.replyText = res.text;
    r.replyAt = res.at;
    await this.reviewsRepo.save(r);
    return this.reviewDto(r);
  }
}
