import { Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../redis/redis.constants';

export type Channel = 'all' | 'web' | 'app';

/**
 * Audiência do website e das apps, lida do PostHog (Query API / HogQL).
 * Configuração (Railway): POSTHOG_PERSONAL_API_KEY (chave pessoal com "query:read"),
 * POSTHOG_PROJECT_ID (ex.: 503003) e POSTHOG_API_HOST (por omissão https://us.posthog.com).
 * Respostas em cache 10 min (Redis) para não gastar a quota do PostHog.
 */
@Injectable()
export class AudienceService {
  private readonly logger = new Logger(AudienceService.name);
  private get$?: (k: string) => Promise<string | null>;
  private set$?: (...a: any[]) => Promise<any>;

  constructor(@Optional() @Inject(REDIS_CLIENT) redis?: RedisClient) {
    if (redis) {
      this.get$ = promisify(redis.get).bind(redis);
      this.set$ = promisify(redis.set).bind(redis) as any;
    }
  }

  get configured() {
    return !!(process.env.POSTHOG_PERSONAL_API_KEY && process.env.POSTHOG_PROJECT_ID);
  }

  /** Website de produção (exclui staging, previews e localhost) e apps */
  private channelSql(ch: Channel) {
    const web = `properties.$lib = 'web' AND properties.$host IN ('encontrarshopping.com', 'www.encontrarshopping.com')`;
    // Apps Flutter: o SDK nativo marca posthog-android / posthog-ios (posthog-flutter em versões antigas).
    // Fica de fora posthog-capture-v1-internal (eventos internos do PostHog, ex.: gravações).
    const app = `properties.$lib IN ('posthog-flutter', 'posthog-android', 'posthog-ios')`;
    return ch === 'web' ? web : ch === 'app' ? app : `((${web}) OR (${app}))`;
  }

  private async query<T = any[]>(sql: string): Promise<T> {
    const host = (process.env.POSTHOG_API_HOST || 'https://us.posthog.com').replace(/\/+$/, '');
    const res = await fetch(`${host}/api/projects/${process.env.POSTHOG_PROJECT_ID}/query/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.POSTHOG_PERSONAL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql } }),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      this.logger.warn(`PostHog ${res.status}: ${text}`);
      throw new ServiceUnavailableException([
        res.status === 401 || res.status === 403
          ? 'A chave do PostHog foi recusada. Confirme POSTHOG_PERSONAL_API_KEY (permissão query:read).'
          : 'O PostHog não respondeu. Tente de novo dentro de momentos.',
      ]);
    }
    const body: any = await res.json();
    return (body.results || []) as T;
  }

  private async cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const k = `analytics:audience:${key}`;
    if (this.get$) {
      const hit = await this.get$(k).catch(() => null);
      if (hit) return JSON.parse(hit);
    }
    const value = await fn();
    if (this.set$) await this.set$(k, JSON.stringify(value), 'EX', 600).catch(() => undefined);
    return value;
  }

  async overview(days: number, channel: Channel) {
    if (!this.configured) {
      return { configured: false };
    }
    const d = [7, 14, 30, 90].includes(days) ? days : 14;
    return this.cached(`${d}:${channel}`, () => this.build(d, channel));
  }

  private async build(d: number, ch: Channel) {
    const f = this.channelSql(ch);
    const cur = `timestamp >= now() - INTERVAL ${d} DAY`;
    const prev = `timestamp < now() - INTERVAL ${d} DAY AND timestamp >= now() - INTERVAL ${2 * d} DAY`;
    const views = `event IN ('$pageview', '$screen')`;

    const [totals, sessions, daily, pages, screens, sources, devices, os, cities, funnel, searches, products, live] =
      await Promise.all([
        this.query(`
          SELECT
            uniqIf(person_id, ${cur}), uniqIf(person_id, ${prev}),
            countIf(${views} AND ${cur}), countIf(${views} AND ${prev}),
            uniqIf(properties.$session_id, ${cur}), uniqIf(properties.$session_id, ${prev}),
            uniqIf(person_id, ${cur} AND properties.$lib = 'web'), uniqIf(person_id, ${cur} AND ${this.channelSql('app')})
          FROM events WHERE timestamp >= now() - INTERVAL ${2 * d} DAY AND ${f}`),
        this.query(`
          SELECT cur, avg(dur), avg(bounce) FROM (
            SELECT properties.$session_id AS s, ${cur} AS cur,
                   dateDiff('second', min(timestamp), max(timestamp)) AS dur,
                   if(countIf(${views}) <= 1, 1, 0) AS bounce
              FROM events
             WHERE timestamp >= now() - INTERVAL ${2 * d} DAY AND ${f} AND properties.$session_id IS NOT NULL
             GROUP BY s, cur)
          GROUP BY cur`),
        this.query(`
          SELECT toDate(timestamp) AS day,
                 uniqIf(person_id, properties.$lib = 'web'), uniqIf(person_id, ${this.channelSql('app')})
            FROM events WHERE ${cur} AND ${f}
           GROUP BY day ORDER BY day`),
        this.query(`
          SELECT properties.$pathname AS p, count() AS n, uniq(person_id)
            FROM events WHERE ${cur} AND event = '$pageview' AND ${this.channelSql('web')}
           GROUP BY p ORDER BY n DESC LIMIT 10`),
        this.query(`
          SELECT properties.$screen_name AS s, count() AS n, uniq(person_id)
            FROM events WHERE ${cur} AND event = '$screen' AND ${this.channelSql('app')}
           GROUP BY s ORDER BY n DESC LIMIT 10`),
        this.query(`
          SELECT coalesce(nullIf(properties.$referring_domain, ''), '$direct') AS r, uniq(person_id) AS n
            FROM events
           WHERE ${cur} AND event = '$pageview' AND ${this.channelSql('web')}
             AND NOT (properties.$referring_domain ILIKE '%encontrarshopping.com%')
           GROUP BY r ORDER BY n DESC LIMIT 8`),
        this.query(`
          SELECT coalesce(properties.$device_type, if(properties.$lib = 'web', 'Desktop', 'Mobile')) AS t, uniq(person_id) AS n
            FROM events WHERE ${cur} AND ${f} GROUP BY t ORDER BY n DESC LIMIT 5`),
        this.query(`
          SELECT coalesce(properties.$os, '—') AS o, uniq(person_id) AS n
            FROM events WHERE ${cur} AND ${f} GROUP BY o ORDER BY n DESC LIMIT 6`),
        this.query(`
          SELECT coalesce(properties.$geoip_city_name, '—') AS c, uniq(person_id) AS n
            FROM events WHERE ${cur} AND ${f} GROUP BY c ORDER BY n DESC LIMIT 8`),
        this.query(`
          SELECT uniqIf(person_id, ${views}),
                 uniqIf(person_id, event = 'product_viewed'),
                 uniqIf(person_id, event = 'product_added_to_cart'),
                 uniqIf(person_id, event IN ('checkout_started', 'guest_checkout_selected')),
                 uniqIf(person_id, event = 'order_completed')
            FROM events WHERE ${cur} AND ${f}`),
        this.query(`
          SELECT lower(trim(toString(properties.search_query))) AS q, count() AS n, avg(toFloat(properties.results_count))
            FROM events WHERE ${cur} AND event = 'search_performed' AND ${f} AND q != ''
           GROUP BY q ORDER BY n DESC LIMIT 10`),
        this.query(`
          SELECT toString(properties.product_name) AS p, uniq(person_id) AS n
            FROM events WHERE ${cur} AND event = 'product_viewed' AND ${f} AND p != ''
           GROUP BY p ORDER BY n DESC LIMIT 10`),
        this.query(`
          SELECT uniqIf(person_id, properties.$lib = 'web'), uniqIf(person_id, ${this.channelSql('app')})
            FROM events WHERE timestamp >= now() - INTERVAL 30 MINUTE AND ${f}`),
      ]);

    const t: any[] = (totals as any[])[0] || [];
    const s = new Map<number, any[]>(((sessions as any[]) || []).map((r: any[]) => [Number(r[0]), r]));
    const sCur = s.get(1) || [];
    const sPrev = s.get(0) || [];
    const num = (v: any) => (v === null || v === undefined ? 0 : Number(v));
    const kpi = (now: any, before: any) => ({ value: num(now), previous: num(before) });
    const rows = (r: any[], label = 0, value = 1) => (r || []).map((x: any[]) => ({ label: String(x[label] ?? '—'), value: num(x[value]) }));
    const f0 = (funnel as any[])[0] || [];
    const l0 = (live as any[])[0] || [];

    return {
      configured: true,
      days: d,
      channel: ch,
      generatedAt: new Date().toISOString(),
      kpis: {
        visitors: kpi(t[0], t[1]),
        views: kpi(t[2], t[3]),
        sessions: kpi(t[4], t[5]),
        sessionDuration: kpi(sCur[1], sPrev[1]),
        bounceRate: kpi(sCur[2], sPrev[2]),
      },
      split: { web: num(t[6]), app: num(t[7]) },
      live: { web: num(l0[0]), app: num(l0[1]) },
      daily: (daily as any[]).map((r: any[]) => ({ day: String(r[0]), web: num(r[1]), app: num(r[2]) })),
      pages: (pages as any[]).map((r: any[]) => ({ label: String(r[0] || '/'), value: num(r[1]), people: num(r[2]) })),
      screens: (screens as any[]).map((r: any[]) => ({ label: String(r[0] || '—'), value: num(r[1]), people: num(r[2]) })),
      sources: rows(sources as any[]),
      devices: rows(devices as any[]),
      os: rows(os as any[]),
      cities: rows(cities as any[]),
      funnel: [
        { step: 'Visitaram', value: num(f0[0]) },
        { step: 'Viram um produto', value: num(f0[1]) },
        { step: 'Adicionaram ao carrinho', value: num(f0[2]) },
        { step: 'Iniciaram o checkout', value: num(f0[3]) },
        { step: 'Concluíram a encomenda', value: num(f0[4]) },
      ],
      searches: (searches as any[]).map((r: any[]) => ({ label: String(r[0]), value: num(r[1]), results: Math.round(num(r[2])) })),
      products: rows(products as any[]),
    };
  }
}
