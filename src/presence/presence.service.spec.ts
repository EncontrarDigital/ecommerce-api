import { PresenceService } from './presence.service';

/** Redis falso (callback, como o cliente redis v3) com só os comandos usados. */
function fakeRedis() {
  const z = new Map<string, number>();
  const sessions = new Set<string>(['sess:ok']);
  return {
    z,
    zadd: (...a: any[]) =>
      a[a.length - 1](
        null,
        (() => {
          for (let i = 1; i < a.length - 1; i += 2) z.set(a[i + 1], a[i]);
        })(),
      ),
    zrem: (_k: string, m: string, done: any) => done(null, z.delete(m) ? 1 : 0),
    zremrangebyscore: (_k: string, _min: string, max: string, done: any) => {
      const lim = Number(max.replace('(', ''));
      for (const [m, s] of z) if (s < lim) z.delete(m);
      done(null, 0);
    },
    zrangebyscore: (_k: string, min: number, _max: string, done: any) =>
      done(
        null,
        [...z].filter(([, s]) => s >= min).map(([m]) => m),
      ),
    exists: (k: string, done: any) => done(null, sessions.has(k) ? 1 : 0),
  };
}

describe('PresenceService', () => {
  it('conta cada utilizador uma vez e esquece sockets desligados ou parados', async () => {
    const redis = fakeRedis();
    const presence = new PresenceService(redis);
    await presence.touch([
      { userId: 1, socketId: 'a' },
      { userId: 1, socketId: 'b' },
      { userId: 2, socketId: 'c' },
    ]);
    redis.z.set('3:old', Date.now() - 120_000); // réplica que morreu
    expect((await presence.onlineUserIds()).sort()).toEqual([1, 2]);

    await presence.remove(2, 'c');
    await presence.remove(1, 'a');
    expect(await presence.onlineUserIds()).toEqual([1]);
    expect(redis.z.has('3:old')).toBe(false);
  });

  it('verifica se a sessão existe', async () => {
    const presence = new PresenceService(fakeRedis());
    expect(await presence.sessionExists('ok')).toBe(true);
    expect(await presence.sessionExists('gone')).toBe(false);
  });
});
