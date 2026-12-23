import { buildDrafts, commitsFromText, lineFromCommit, parseSources, versionGte } from './release-notes.generator';

const c = (repoKey: string, message: string) => ({ repoKey, sha: 'abc1234def', message, date: '2026-12-23' });

describe('release-notes generator (sem IA)', () => {
  it('feat do website vira linha Novo para clientes', () => {
    expect(lineFromCommit(c('web', 'feat(checkout): pagamento com multicaixa express'))).toMatchObject({
      kind: 'new', audience: 'customer', text: 'Pagamento com multicaixa express.',
    });
  });

  it('a linha Nota: manda no texto e Público: no público', () => {
    const l = lineFromCommit(c('api', 'fix(orders): socket\n\nNota: O estado da encomenda atualiza sozinho\nPúblico: clientes'));
    expect(l).toMatchObject({ kind: 'fixed', audience: 'customer', text: 'O estado da encomenda atualiza sozinho.' });
  });

  it('o que é interno nunca entra', () => {
    expect(lineFromCommit(c('api', 'refactor(perms): syncCatalog por área'))).toBeNull();
    expect(lineFromCommit(c('core', 'fix(seguranca): role:admin em 83 rotas'))).toBeNull();
    expect(lineFromCommit(c('web', 'chore: bump deps'))).toBeNull();
    expect(lineFromCommit(c('web', 'Merge branch fix/x'))).toBeNull();
    expect(lineFromCommit(c('web', 'ajustes'))).toBeNull();
    expect(lineFromCommit(c('web', 'feat(x): coisa\n\nPúblico: interno'))).toBeNull();
  });

  it('o painel nunca fala com clientes, mesmo que o commit diga', () => {
    expect(lineFromCommit(c('admin', 'feat: x nova coisa visível\n\nPúblico: clientes'))?.audience).toBe('team');
  });

  it('linhas da equipa sem permissão ficam sem permissão (só o super admin vê)', () => {
    expect(lineFromCommit(c('admin', 'feat(comunicacao): campanhas recorrentes'))?.permission).toBeNull();
    expect(lineFromCommit(c('admin', 'feat: campanhas recorrentes\n\nPermissão: Campaigns'))?.permission).toBe('Campaigns');
  });

  it('agrupa por público, sem repetidos, Novo primeiro', () => {
    const d = buildDrafts([
      c('web', 'fix: fotos voltaram a aparecer'),
      c('web', 'feat: pagamento online no checkout'),
      c('app', 'feat: pagamento online no checkout'),
      c('admin', 'feat: cadeado por área nas permissões'),
      c('partner', 'feat: aceitar encomenda com um toque'),
    ]);
    expect(d.map((x) => x.audience)).toEqual(['customer', 'partner', 'team']);
    expect(d[0].lines.map((l) => l.kind)).toEqual(['new', 'fixed']);
    expect(d[0].platforms.sort()).toEqual(['android', 'ios', 'web']);
    expect(d[2].platforms).toEqual(['admin']);
  });

  it('texto colado e versões', () => {
    expect(commitsFromText('abc1234 feat: um\ndef5678 fix: dois', 'web')).toHaveLength(2);
    expect(versionGte('2.3.10', '2.3.9')).toBe(true);
    expect(versionGte('2.3.5', '2.3.6')).toBe(false);
    expect(parseSources('web=a/b@master,api=c/d')).toEqual([
      { key: 'web', repo: 'a/b', branch: 'master' },
      { key: 'api', repo: 'c/d', branch: 'main' },
    ]);
  });
});
