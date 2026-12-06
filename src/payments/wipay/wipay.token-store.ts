import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import { WIPAY_CONFIG, WipayConfig } from './wipay.config';

export interface StoredToken {
  token: string;
  expiresAt: number;
}

interface SignatureTokens {
  current?: StoredToken;
  previous?: StoredToken;
}

/** Renova o token de assinatura só quando falta menos disto para expirar */
const RENEW_BEFORE_MS = 60 * 60 * 1000;
const LOCK_TTL_MS = 15_000;

/**
 * Cada pedido à WiPay com scope "signature" cria um token NOVO e a WiPay assina os callbacks com o mais
 * recente. Por isso o token tem de ser partilhado (réplicas, redeploys) e pedido o menos possível:
 * guarda-se no Redis o atual e o anterior, e só se renova perto de expirar, com lock.
 */
@Injectable()
export class WipayTokenStore {
  private readonly logger = new Logger(WipayTokenStore.name);
  private memory: SignatureTokens = {};
  private readonly key: string;
  private readonly lockKey: string;
  private readonly get$?: (key: string) => Promise<string | null>;
  private readonly set$?: (...args: unknown[]) => Promise<unknown>;
  private readonly del$?: (key: string) => Promise<unknown>;

  constructor(
    @Inject(WIPAY_CONFIG) config: WipayConfig,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: RedisClient,
  ) {
    // Uma chave por credencial (sandbox e produção não se misturam); o client_id não vai em claro
    const id = createHash('sha256').update(config.clientId || 'none').digest('hex').slice(0, 16);
    this.key = `wipay:signature-token:${id}`;
    this.lockKey = `${this.key}:lock`;
    if (redis) {
      this.get$ = promisify(redis.get).bind(redis);
      this.set$ = promisify(redis.set).bind(redis) as any;
      this.del$ = promisify(redis.del).bind(redis);
    }
  }

  /** Tokens que podem ter assinado um callback agora (atual e anterior, não expirados) */
  async candidates(): Promise<StoredToken[]> {
    const tokens = await this.read();
    return [tokens.current, tokens.previous].filter((t): t is StoredToken => !!t && t.expiresAt > Date.now());
  }

  /**
   * Devolve um token atual; pede um novo à WiPay (via fetchNew) só se não houver ou estiver perto de expirar.
   * Com várias réplicas, só a que obtém o lock pede; as outras esperam e leem o resultado.
   */
  async ensureCurrent(fetchNew: () => Promise<StoredToken>): Promise<StoredToken> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const tokens = await this.read();
      if (tokens.current && tokens.current.expiresAt - RENEW_BEFORE_MS > Date.now()) {
        return tokens.current;
      }
      if (await this.lock()) {
        try {
          const again = await this.read();
          if (again.current && again.current.expiresAt - RENEW_BEFORE_MS > Date.now()) return again.current;
          const fresh = await fetchNew();
          await this.write({ current: fresh, previous: again.current });
          this.logger.log(`Novo token de assinatura WiPay (${describeToken(fresh.token)})`);
          return fresh;
        } finally {
          await this.unlock();
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('WiPay: não foi possível obter o token de assinatura (lock ocupado)');
  }

  private async read(): Promise<SignatureTokens> {
    if (!this.get$) return this.memory;
    try {
      const raw = await this.get$(this.key);
      return raw ? (JSON.parse(raw) as SignatureTokens) : this.memory;
    } catch (error) {
      this.logger.warn(`Redis indisponível, a usar memória: ${(error as Error).message}`);
      return this.memory;
    }
  }

  private async write(tokens: SignatureTokens) {
    this.memory = tokens;
    if (!this.set$) return;
    const ttl = Math.max(...[tokens.current, tokens.previous].map((t) => (t ? t.expiresAt - Date.now() : 0)));
    try {
      await this.set$(this.key, JSON.stringify(tokens), 'PX', Math.max(ttl, 60_000));
    } catch (error) {
      this.logger.warn(`Não foi possível guardar o token no Redis: ${(error as Error).message}`);
    }
  }

  private async lock(): Promise<boolean> {
    if (!this.set$) return true;
    try {
      return (await this.set$(this.lockKey, String(process.pid), 'PX', LOCK_TTL_MS, 'NX')) === 'OK';
    } catch {
      return true; // sem Redis: segue sem lock
    }
  }

  private async unlock() {
    try {
      await this.del$?.(this.lockKey);
    } catch {
      // expira sozinho
    }
  }
}

/** Identificação do token para logs, sem o segredo: token_id do JWT (ou hash) */
export function describeToken(token: string): string {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
    if (claims?.token_id) return `token_id ${String(claims.token_id).slice(0, 8)}…`;
  } catch {
    // não é JWT
  }
  return `sha ${createHash('sha256').update(token).digest('hex').slice(0, 8)}`;
}
