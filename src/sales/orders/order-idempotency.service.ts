import { ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../../redis/redis.constants';

/** Quanto tempo uma chave fica associada à encomenda criada */
const KEY_TTL_MS = 24 * 60 * 60 * 1000;
/** Quanto tempo um segundo pedido espera que o primeiro termine */
const WAIT_MS = 15_000;
const POLL_MS = 300;
const KEY_FORMAT = /^[A-Za-z0-9_-]{16,80}$/;

interface Entry {
  /** dono da chave: email do contacto (em hash) — a chave não serve para ler encomendas de outros */
  owner: string;
  orderId?: number;
}

/**
 * Idempotência na criação de encomendas (padrão "Idempotency-Key", como no Stripe):
 * o mesmo checkout (duplo clique, dois separadores, rede lenta, nova tentativa) nunca cria duas encomendas.
 * O 1.º pedido reserva a chave (SET NX); os seguintes esperam e recebem a mesma encomenda.
 * Sem Redis, usa memória (protege só dentro da mesma réplica).
 */
@Injectable()
export class OrderIdempotencyService {
  private readonly logger = new Logger(OrderIdempotencyService.name);
  private readonly memory = new Map<string, { entry: Entry; expiresAt: number }>();
  private get$?: (key: string) => Promise<string | null>;
  private set$?: (...args: any[]) => Promise<string | null>;
  private del$?: (key: string) => Promise<number>;

  constructor(@Optional() @Inject(REDIS_CLIENT) redis?: RedisClient) {
    if (redis) {
      this.get$ = promisify(redis.get).bind(redis);
      this.set$ = promisify(redis.set).bind(redis) as any;
      this.del$ = promisify(redis.del).bind(redis) as any;
    }
  }

  /** Chave válida enviada pelo cliente, ou undefined (sem idempotência) */
  normalize(raw: unknown): string | undefined {
    const key = Array.isArray(raw) ? raw[0] : raw;
    if (typeof key !== 'string') return undefined;
    const trimmed = key.trim();
    return KEY_FORMAT.test(trimmed) ? trimmed : undefined;
  }

  /**
   * Executa `create` uma só vez por chave. Pedidos repetidos devolvem `load(orderId)` da 1.ª encomenda.
   */
  async run<T extends { id: number }>(
    key: string,
    ownerEmail: string,
    create: () => Promise<T>,
    load: (orderId: number) => Promise<T>,
  ): Promise<T> {
    const redisKey = `orders:idempotency:${createHash('sha256').update(key).digest('hex')}`;
    const owner = createHash('sha256').update((ownerEmail || '').trim().toLowerCase()).digest('hex');

    if (await this.reserve(redisKey, { owner })) {
      try {
        const created = await create();
        await this.store(redisKey, { owner, orderId: created.id });
        return created;
      } catch (error) {
        // Falhou (validação, stock, método indisponível…): a chave fica livre para nova tentativa
        await this.release(redisKey);
        throw error;
      }
    }

    // Já existe um pedido com esta chave: esperar pelo resultado
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const entry = await this.read(redisKey);
      if (!entry) {
        // O 1.º pedido falhou e libertou a chave: tentar de novo como 1.º
        return this.run(key, ownerEmail, create, load);
      }
      if (entry.owner !== owner) {
        throw new ConflictException(['Idempotency-Key already used for another order']);
      }
      if (entry.orderId) {
        this.logger.log(`Pedido repetido (Idempotency-Key): devolvida a encomenda ${entry.orderId}`);
        return load(entry.orderId);
      }
      if (Date.now() > deadline) {
        throw new ConflictException(['order is still being processed, try again shortly']);
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  private async reserve(key: string, entry: Entry): Promise<boolean> {
    if (this.set$) {
      try {
        return (await this.set$(key, JSON.stringify(entry), 'PX', KEY_TTL_MS, 'NX')) === 'OK';
      } catch (error) {
        this.logger.warn(`Redis indisponível, idempotência em memória: ${(error as Error).message}`);
      }
    }
    this.purgeMemory();
    if (this.memory.has(key)) return false;
    this.memory.set(key, { entry, expiresAt: Date.now() + KEY_TTL_MS });
    return true;
  }

  private async store(key: string, entry: Entry) {
    this.memory.set(key, { entry, expiresAt: Date.now() + KEY_TTL_MS });
    if (!this.set$) return;
    try {
      await this.set$(key, JSON.stringify(entry), 'PX', KEY_TTL_MS);
    } catch (error) {
      this.logger.warn(`Não foi possível guardar a chave de idempotência: ${(error as Error).message}`);
    }
  }

  private async read(key: string): Promise<Entry | null> {
    if (this.get$) {
      try {
        const raw = await this.get$(key);
        return raw ? (JSON.parse(raw) as Entry) : null;
      } catch {
        /* usa a memória */
      }
    }
    this.purgeMemory();
    return this.memory.get(key)?.entry ?? null;
  }

  private async release(key: string) {
    this.memory.delete(key);
    if (!this.del$) return;
    try {
      await this.del$(key);
    } catch {
      /* expira sozinha */
    }
  }

  private purgeMemory() {
    const now = Date.now();
    for (const [k, v] of this.memory) if (v.expiresAt < now) this.memory.delete(k);
  }
}
