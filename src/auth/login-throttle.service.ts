import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../redis/redis.constants';

/** Falhas por email antes de bloquear */
export const MAX_FAILURES_PER_EMAIL = 5;
/** Falhas por IP (mais alto: em Angola muitos clientes partilham IP da operadora) */
export const MAX_FAILURES_PER_IP = 20;
/** Janela das falhas e duração do bloqueio */
export const LOCK_WINDOW_MS = 15 * 60 * 1000;

/**
 * Limite de tentativas de login (força bruta): 5 falhas por email ou 20 por IP em 15 min
 * bloqueiam durante 15 min. Contadores no Redis (partilhados entre réplicas); memória se falhar.
 */
@Injectable()
export class LoginThrottleService {
  private readonly logger = new Logger(LoginThrottleService.name);
  private readonly memory = new Map<string, { count: number; expiresAt: number }>();
  private incr$?: (key: string) => Promise<number>;
  private pexpire$?: (key: string, ms: number) => Promise<number>;
  private get$?: (key: string) => Promise<string | null>;
  private pttl$?: (key: string) => Promise<number>;
  private del$?: (key: string) => Promise<number>;
  private set$?: (...args: any[]) => Promise<string | null>;

  constructor(@Optional() @Inject(REDIS_CLIENT) redis?: RedisClient) {
    if (redis) {
      this.incr$ = promisify(redis.incr).bind(redis);
      this.pexpire$ = promisify(redis.pexpire).bind(redis) as any;
      this.get$ = promisify(redis.get).bind(redis);
      this.pttl$ = promisify(redis.pttl).bind(redis) as any;
      this.del$ = promisify(redis.del).bind(redis) as any;
      this.set$ = promisify(redis.set).bind(redis) as any;
    }
  }

  private emailKey(email: string) {
    const h = createHash('sha256').update((email || '').trim().toLowerCase()).digest('hex').slice(0, 32);
    return `auth:login-fail:email:${h}`;
  }

  private ipKey(ip: string) {
    return `auth:login-fail:ip:${ip || 'unknown'}`;
  }

  /** Lança 429 se o email ou o IP estiverem bloqueados */
  async assertAllowed(email: string, ip: string): Promise<void> {
    const [e, i] = await Promise.all([this.read(this.emailKey(email)), this.read(this.ipKey(ip))]);
    const blocked =
      (e.count >= MAX_FAILURES_PER_EMAIL && e.ttlMs) || (i.count >= MAX_FAILURES_PER_IP && i.ttlMs) || 0;
    if (blocked) {
      const minutes = Math.max(1, Math.ceil(blocked / 60_000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: [`Demasiadas tentativas falhadas. Tente novamente dentro de ${minutes} min.`],
          retryAfterSeconds: Math.ceil(blocked / 1000),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Regista uma falha; devolve true se esta falha bloqueou o email */
  async recordFailure(email: string, ip: string): Promise<boolean> {
    const [e] = await Promise.all([this.bump(this.emailKey(email)), this.bump(this.ipKey(ip))]);
    return e === MAX_FAILURES_PER_EMAIL;
  }

  /** Login certo: limpa as falhas do email (as do IP expiram sozinhas) */
  async recordSuccess(email: string): Promise<void> {
    const key = this.emailKey(email);
    this.memory.delete(key);
    if (this.del$) await this.del$(key).catch(() => undefined);
  }

  /** Desbloqueio manual (suporte): limpa as falhas do email e, se indicado, do IP */
  async unlock(email: string, ip?: string): Promise<boolean> {
    const keys = [this.emailKey(email), ...(ip ? [this.ipKey(ip)] : [])];
    const before = await this.read(keys[0]);
    for (const key of keys) {
      this.memory.delete(key);
      if (this.del$) await this.del$(key).catch(() => undefined);
    }
    return before.count >= MAX_FAILURES_PER_EMAIL && before.ttlMs > 0;
  }

  /** true só na primeira vez em 6 h por email: evita repetir o aviso de bloqueio */
  async firstAlert(email: string): Promise<boolean> {
    const key = this.emailKey(email).replace('login-fail', 'login-alert');
    const ttl = 6 * 60 * 60 * 1000;
    if (this.set$) {
      try {
        return (await this.set$(key, '1', 'PX', ttl, 'NX')) === 'OK';
      } catch {
        /* memória */
      }
    }
    const now = Date.now();
    const cur = this.memory.get(key);
    if (cur && cur.expiresAt > now) return false;
    this.memory.set(key, { count: 1, expiresAt: now + ttl });
    return true;
  }

  private async bump(key: string): Promise<number> {
    if (this.incr$ && this.pexpire$) {
      try {
        const n = await this.incr$(key);
        if (n === 1) await this.pexpire$(key, LOCK_WINDOW_MS);
        return n;
      } catch (error) {
        this.logger.warn(`Redis indisponível no limite de login: ${(error as Error).message}`);
      }
    }
    const now = Date.now();
    const cur = this.memory.get(key);
    const next = cur && cur.expiresAt > now ? { ...cur, count: cur.count + 1 } : { count: 1, expiresAt: now + LOCK_WINDOW_MS };
    this.memory.set(key, next);
    return next.count;
  }

  private async read(key: string): Promise<{ count: number; ttlMs: number }> {
    if (this.get$ && this.pttl$) {
      try {
        const [raw, ttl] = await Promise.all([this.get$(key), this.pttl$(key)]);
        return { count: Number(raw || 0), ttlMs: ttl > 0 ? ttl : 0 };
      } catch {
        /* memória */
      }
    }
    const cur = this.memory.get(key);
    const now = Date.now();
    return cur && cur.expiresAt > now ? { count: cur.count, ttlMs: cur.expiresAt - now } : { count: 0, ttlMs: 0 };
  }
}
