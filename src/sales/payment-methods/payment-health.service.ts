import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../../redis/redis.constants';

/** Falhas seguidas que pausam o pagamento online */
export const BREAKER_FAILURES = 3;
/** Janela em que as falhas contam */
export const BREAKER_WINDOW_MS = 5 * 60 * 1000;
/** Tempo de pausa automática */
export const BREAKER_PAUSE_MS = 15 * 60 * 1000;

const KEY = 'payments:wipay:health';

export interface PaymentHealth {
  /** Pausado automaticamente até esta data (ISO), ou null */
  pausedUntil: string | null;
  /** Falhas recentes dentro da janela */
  recentFailures: number;
  lastError: string | null;
  lastFailureAt: string | null;
}

interface State {
  failures: number[];
  pausedUntil: number | null;
  lastError: string | null;
}

/**
 * Circuit breaker do pagamento online (WiPay): 3 falhas ao abrir o pagamento em 5 min
 * escondem a opção durante 15 min. Partilhado entre réplicas via Redis (memória se o Redis falhar).
 */
@Injectable()
export class PaymentHealthService {
  private readonly logger = new Logger(PaymentHealthService.name);
  private memory: State = { failures: [], pausedUntil: null, lastError: null };
  private get$?: (key: string) => Promise<string | null>;
  private set$?: (...args: any[]) => Promise<string | null>;

  constructor(@Optional() @Inject(REDIS_CLIENT) redis?: RedisClient) {
    if (redis) {
      this.get$ = promisify(redis.get).bind(redis);
      this.set$ = promisify(redis.set).bind(redis) as any;
    }
  }

  /** Pagamento online em pausa automática agora? */
  async isPaused(now = Date.now()): Promise<boolean> {
    const s = await this.read();
    return !!s.pausedUntil && s.pausedUntil > now;
  }

  async status(now = Date.now()): Promise<PaymentHealth> {
    const s = await this.read();
    const recent = s.failures.filter((t) => now - t < BREAKER_WINDOW_MS);
    const last = s.failures.length ? Math.max(...s.failures) : null;
    return {
      pausedUntil: s.pausedUntil && s.pausedUntil > now ? new Date(s.pausedUntil).toISOString() : null,
      recentFailures: recent.length,
      lastError: s.lastError,
      lastFailureAt: last ? new Date(last).toISOString() : null,
    };
  }

  /** Regista uma falha; devolve true se esta falha pôs o pagamento em pausa */
  async recordFailure(error: string, now = Date.now()): Promise<boolean> {
    const s = await this.read();
    const failures = [...s.failures.filter((t) => now - t < BREAKER_WINDOW_MS), now].slice(-10);
    const alreadyPaused = !!s.pausedUntil && s.pausedUntil > now;
    const trip = !alreadyPaused && failures.length >= BREAKER_FAILURES;
    await this.write({
      failures: trip ? [] : failures,
      pausedUntil: trip ? now + BREAKER_PAUSE_MS : s.pausedUntil,
      lastError: error.slice(0, 300),
    });
    if (trip) this.logger.warn(`Pagamento online em pausa 15 min: ${failures.length} falhas seguidas (${error})`);
    return trip;
  }

  /** Um pagamento aberto com sucesso limpa as falhas */
  async recordSuccess(): Promise<void> {
    const s = await this.read();
    if (!s.failures.length) return;
    await this.write({ ...s, failures: [] });
  }

  /** Reativar já (admin) */
  async reset(): Promise<void> {
    const s = await this.read();
    await this.write({ failures: [], pausedUntil: null, lastError: s.lastError });
  }

  private async read(): Promise<State> {
    if (this.get$) {
      try {
        const raw = await this.get$(KEY);
        if (raw) return { ...this.memory, ...(JSON.parse(raw) as State) };
        return this.memory;
      } catch {
        /* memória */
      }
    }
    return this.memory;
  }

  private async write(state: State) {
    this.memory = state;
    if (!this.set$) return;
    try {
      await this.set$(KEY, JSON.stringify(state), 'PX', 24 * 60 * 60 * 1000);
    } catch (error) {
      this.logger.warn(`Não foi possível guardar o estado da WiPay no Redis: ${(error as Error).message}`);
    }
  }
}
