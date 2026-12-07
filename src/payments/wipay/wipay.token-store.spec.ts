import { WipayTokenStore } from './wipay.token-store';

const config: any = { clientId: 'wp_test' };
const hour = 3_600_000;

/** Redis v3 em memória (callbacks) com SET NX/PX */
function fakeRedis() {
  const data = new Map<string, string>();
  return {
    data,
    get: (k: string, cb: any) => cb(null, data.get(k) ?? null),
    set: (k: string, v: string, ...rest: any[]) => {
      const cb = rest.pop();
      if (rest.includes('NX') && data.has(k)) return cb(null, null);
      data.set(k, v);
      cb(null, 'OK');
    },
    del: (k: string, cb: any) => {
      data.delete(k);
      cb(null, 1);
    },
  } as any;
}

describe('WipayTokenStore', () => {
  it('reutiliza o token guardado: só pede à WiPay quando não há ou está perto de expirar', async () => {
    const redis = fakeRedis();
    const store = new WipayTokenStore(config, redis);
    const fetch = jest.fn(async () => ({ token: 'a', expiresAt: Date.now() + 24 * hour }));

    await store.ensureCurrent(fetch);
    await store.ensureCurrent(fetch);
    // outra réplica (outra instância) com o mesmo Redis
    await new WipayTokenStore(config, redis).ensureCurrent(fetch);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('ao renovar guarda o novo como atual e o antigo como anterior', async () => {
    const redis = fakeRedis();
    const store = new WipayTokenStore(config, redis);
    await store.ensureCurrent(async () => ({ token: 'velho', expiresAt: Date.now() + 30 * 60_000 }));
    await store.ensureCurrent(async () => ({ token: 'novo', expiresAt: Date.now() + 24 * hour }));
    const tokens = (await store.candidates()).map((t) => t.token);
    expect(tokens).toEqual(['novo', 'velho']);
  });

  it('com o lock ocupado espera e lê o token obtido pela outra réplica', async () => {
    const redis = fakeRedis();
    const store = new WipayTokenStore(config, redis);
    const key = [...(store as any).lockKey];
    redis.data.set(key.join(''), 'outra');
    setTimeout(() => {
      redis.data.set((store as any).key, JSON.stringify({ current: { token: 'da-outra', expiresAt: Date.now() + 24 * hour } }));
      redis.data.delete(key.join(''));
    }, 100);
    const fetch = jest.fn();
    await expect(store.ensureCurrent(fetch)).resolves.toMatchObject({ token: 'da-outra' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sem Redis funciona em memória', async () => {
    const store = new WipayTokenStore(config, undefined);
    await store.ensureCurrent(async () => ({ token: 'm', expiresAt: Date.now() + 24 * hour }));
    expect((await store.candidates())[0].token).toBe('m');
  });
});
