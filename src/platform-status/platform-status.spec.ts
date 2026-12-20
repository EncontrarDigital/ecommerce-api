import { compareVersions, normalizePlatformStatus, parsePlatformStatus, publicPlatformStatus } from './platform-status';

describe('platform-status', () => {
  it('valores por omissão: tudo ligado, sem avisos, sem versão mínima', () => {
    const s = parsePlatformStatus('{}');
    expect(s.maintenance.web.enabled).toBe(false);
    expect(s.maintenance.ios.title).toBe('Estamos em manutenção');
    expect(s.notices).toEqual([]);
    expect(s.apps.android.minVersion).toBeNull();
    expect(s.apps.ios.storeUrl).toContain('apps.apple.com');
  });

  it('JSON inválido não parte nada', () => {
    expect(parsePlatformStatus('{oops').maintenance.android.enabled).toBe(false);
  });

  it('normaliza avisos, canais, níveis, links e versões', () => {
    const s = normalizePlatformStatus({
      maintenance: { android: { enabled: 'true', message: ' Voltamos às 18h ' } },
      notices: [
        { text: 'Imagens em atualização', channels: ['web', 'x'], level: 'nope', linkUrl: 'javascript:alert(1)' },
        { text: '' },
      ],
      apps: { ios: { minVersion: '2.3.2', recommendedVersion: 'abc', storeUrl: 'ftp://x' } },
    });
    expect(s.maintenance.android).toMatchObject({ enabled: true, message: 'Voltamos às 18h' });
    expect(s.notices).toHaveLength(1);
    expect(s.notices[0]).toMatchObject({ channels: ['web'], level: 'info', linkUrl: null, active: true });
    expect(s.apps.ios.minVersion).toBe('2.3.2');
    expect(s.apps.ios.recommendedVersion).toBeNull();
    expect(s.apps.ios.storeUrl).toContain('apps.apple.com');
  });

  it('o público só vê avisos ativos e dentro do período', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const s = normalizePlatformStatus({
      updatedBy: 'Admin',
      notices: [
        { id: 'a', text: 'ativo' },
        { id: 'b', text: 'inativo', active: false },
        { id: 'c', text: 'futuro', startsAt: '2026-12-21T00:00:00Z' },
        { id: 'd', text: 'acabou', endsAt: '2026-12-19T00:00:00Z' },
      ],
    });
    const p = publicPlatformStatus(s, now);
    expect(p.notices.map((n) => n.id)).toEqual(['a']);
    expect(p.updatedBy).toBeNull();
  });

  it('compara versões numericamente', () => {
    expect(compareVersions('2.3.10', '2.3.9')).toBe(1);
    expect(compareVersions('2.3', '2.3.0')).toBe(0);
    expect(compareVersions('1.9.9', '2.0.0')).toBe(-1);
  });
});
