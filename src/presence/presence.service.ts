import { Inject, Injectable, Logger } from '@nestjs/common';
import { REDIS_CLIENT } from '../redis/redis.constants';

/** Sockets ligados: membro "userId:socketId", pontuação = última vez visto (ms). */
const KEY = 'presence:online';
/** Cada réplica renova os seus sockets a cada 30 s; sem renovação durante 90 s, o socket conta como desligado. */
export const PRESENCE_HEARTBEAT_MS = 30_000;
const STALE_MS = 90_000;

/**
 * Quem está online no admin / painel das lojas, partilhado entre réplicas pelo Redis.
 * Um utilizador está online enquanto tiver pelo menos um socket ligado com sessão válida.
 */
@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: any) {}

  private run<T = any>(cmd: string, ...args: any[]): Promise<T> {
    return new Promise((resolve, reject) =>
      this.redis[cmd](...args, (err: any, res: T) =>
        err ? reject(err) : resolve(res),
      ),
    );
  }

  /** Marca (ou renova) os sockets como ligados agora. */
  async touch(entries: { userId: number; socketId: string }[]): Promise<void> {
    if (!entries.length) return;
    const now = Date.now();
    const args = entries.flatMap((e) => [now, `${e.userId}:${e.socketId}`]);
    await this.run('zadd', KEY, ...args).catch((e) =>
      this.logger.warn(`touch: ${e?.message}`),
    );
  }

  async remove(userId: number, socketId: string): Promise<void> {
    await this.run('zrem', KEY, `${userId}:${socketId}`).catch((e) =>
      this.logger.warn(`remove: ${e?.message}`),
    );
  }

  /** IDs dos utilizadores online (sem repetidos). Também limpa sockets de réplicas que morreram. */
  async onlineUserIds(): Promise<number[]> {
    const min = Date.now() - STALE_MS;
    await this.run('zremrangebyscore', KEY, '-inf', `(${min}`).catch(
      () => undefined,
    );
    const members: string[] = await this.run('zrangebyscore', KEY, min, '+inf');
    return [
      ...new Set(
        (members || []).map((m) => Number(m.split(':')[0])).filter(Boolean),
      ),
    ];
  }

  /** A sessão (express-session no Redis) ainda existe? Falha de Redis conta como sim. */
  async sessionExists(sid: string): Promise<boolean> {
    return this.run<number>('exists', `sess:${sid}`).then(
      (n) => n === 1,
      () => true,
    );
  }
}
