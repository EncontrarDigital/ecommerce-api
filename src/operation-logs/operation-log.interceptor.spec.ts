import { redactSecrets } from './operation-log.interceptor';

describe('redactSecrets', () => {
  it('removes passwords and tokens, keeps other fields', () => {
    const out = redactSecrets({ email: 'a@b.ao', password: 'x', nested: { token: 't', name: 'n' }, list: [{ newPassword: 'y' }] });
    expect(out).toEqual({ email: 'a@b.ao', password: '***', nested: { token: '***', name: 'n' }, list: [{ newPassword: '***' }] });
  });

  it('leaves primitives untouched', () => {
    expect(redactSecrets('abc')).toBe('abc');
    expect(redactSecrets(null)).toBeNull();
  });
});
