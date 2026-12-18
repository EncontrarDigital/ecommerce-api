import {
  buildReport,
  highlights,
  lastFriday21,
  luandaDay,
  luandaWeek,
  renderHtml,
  renderPdf,
  ReportLog,
  ReportUser,
} from './operation-logs-report.builder';
import * as fs from 'fs';
import * as path from 'path';

const users: ReportUser[] = [
  {
    id: 1,
    firstName: 'Ana',
    lastName: 'Silva',
    email: 'ana@x.ao',
    role: 'admin',
  },
  { id: 2, firstName: 'Rui', lastName: '', email: 'rui@x.ao', role: 'manager' },
  {
    id: 3,
    firstName: '',
    lastName: '',
    email: 'cliente@x.ao',
    role: 'customer',
  },
];

const at = (hhmm: string, day = '2026-12-17') =>
  new Date(`${day}T${hhmm}:00+01:00`);

const logs: ReportLog[] = [
  {
    id: 1,
    userId: 1,
    action: 'update',
    entity: 'Products',
    entityId: '10',
    details: { body: { price: 1500 } },
    timestamp: at('09:15'),
  },
  {
    id: 2,
    userId: 1,
    action: 'create',
    entity: 'Promotions',
    details: { body: { name: 'Natal' } },
    timestamp: at('10:00'),
  },
  {
    id: 3,
    userId: 2,
    action: 'delete',
    entity: 'Categories',
    entityId: '5',
    timestamp: at('11:30'),
  },
  {
    id: 4,
    userId: 2,
    action: 'update',
    entity: 'Users',
    entityId: '9',
    details: { body: { role: 'admin' } },
    timestamp: at('12:00'),
  },
  {
    id: 5,
    userId: 3,
    action: 'create',
    entity: 'Carts',
    timestamp: at('13:00'),
  },
  {
    id: 6,
    userId: 3,
    action: 'update',
    entity: 'Address',
    timestamp: at('13:05'),
  },
  {
    id: 7,
    userId: 0,
    action: 'login failed',
    entity: 'auth',
    details: { email: 'X@y.ao', ip: '1.2.3.4' },
    timestamp: at('14:00'),
  },
  {
    id: 8,
    userId: 0,
    action: 'login failed',
    entity: 'auth',
    details: { email: 'x@y.ao', ip: '1.2.3.5' },
    timestamp: at('14:01'),
  },
  {
    id: 10,
    userId: 77,
    action: 'delete',
    entity: 'Users',
    entityId: '12',
    timestamp: at('15:00'),
  },
  {
    id: 11,
    userId: 2,
    action: 'log in',
    entity: 'auth',
    details: { ip: '10.0.0.2' },
    timestamp: at('09:00'),
  },
  {
    id: 9,
    userId: 1,
    action: 'log in',
    entity: 'auth',
    details: { area: 'admin', ip: '10.0.0.1' },
    timestamp: at('08:58'),
  },
];

describe('relatório de operações', () => {
  it('dia de Luanda vai das 00:00 às 24:00 (UTC+1)', () => {
    const d = luandaDay(new Date('2026-12-17T23:30:00Z')); // 00:30 de 18/12 em Luanda
    expect(d.label).toBe('18/12/2026');
    expect(d.start.toISOString()).toBe('2026-12-17T23:00:00.000Z');
    expect(d.end.toISOString()).toBe('2026-12-18T23:00:00.000Z');
  });

  const data = buildReport(logs, users, luandaDay(at('12:00')), 2);

  it('separa equipa, clientes e segurança', () => {
    expect(data.totals).toEqual({
      team: 5,
      teamPeople: 3,
      customers: 2,
      customerPeople: 1,
      deletes: 2,
      sensitive: 4,
      failedLogins: 2,
    });
    expect(data.people.map((p) => [p.name, p.total, p.first, p.last])).toEqual([
      ['Ana Silva', 2, '09:15', '10:00'],
      ['Rui', 2, '11:30', '12:00'],
      ['Utilizador #77', 1, '15:00', '15:00'],
    ]);
    expect(data.customerAreas).toEqual([
      { area: 'Carrinho', total: 1 },
      { area: 'Moradas', total: 1 },
    ]);
    expect(data.security.failures).toEqual([
      {
        email: 'x@y.ao',
        outcome: 'Palavra-passe errada',
        count: 2,
        ips: '1.2.3.4, 1.2.3.5',
        last: '14:01',
      },
    ]);
    expect(data.security.adminLogins).toEqual([
      { name: 'Ana Silva', role: 'Administrador', count: 1, ips: '10.0.0.1' },
      { name: 'Rui', role: 'Gestor', count: 1, ips: '10.0.0.2' },
    ]);
  });

  it('assinala preços, apagados e utilizadores', () => {
    expect(data.sensitive.map((r) => r.what)).toEqual([
      'Alterou o produto #10: preço → 1500 Kz',
      'Apagou a categoria #5',
      'Alterou o utilizador #9: perfil Admin',
      'Apagou o utilizador #12',
    ]);
    expect(highlights(data)[0]).toBe(
      'A equipa fez 5 alterações, 3 a mais do que no dia anterior. Há 4 situações para verificar e 2 tentativas de login falhadas.',
    );
  });

  it('HTML escapa texto e o PDF fica pequeno', () => {
    const evil = buildReport(
      [
        {
          id: 1,
          userId: 1,
          action: 'create',
          entity: 'Promotions',
          details: { body: { name: '<script>' } },
          timestamp: at('10:00'),
        },
      ],
      users,
      luandaDay(at('12:00')),
      null,
    );
    expect(renderHtml(evil)).not.toContain('<script>');
    const many: ReportLog[] = Array.from({ length: 3000 }, (_, i) => ({
      id: i,
      userId: 1 + (i % 2),
      action: 'update',
      entity: 'Products',
      entityId: String(i),
      timestamp: at('10:00'),
    }));
    const logo = fs.readFileSync(
      path.join(process.cwd(), 'public', 'logo-report.png'),
    );
    const pdf = renderPdf(
      buildReport(many, users, luandaDay(at('12:00')), null),
      logo,
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.length).toBeLessThan(500 * 1024);
  });

  it('semana: sexta às 21:00 até sexta às 21:00, horas com data', () => {
    // 18/12/2026 é sexta-feira
    expect(lastFriday21(new Date('2026-12-18T20:01:00Z')).toISOString()).toBe(
      '2026-12-18T20:00:00.000Z',
    );
    expect(lastFriday21(new Date('2026-12-18T19:59:00Z')).toISOString()).toBe(
      '2026-12-11T20:00:00.000Z',
    );
    expect(lastFriday21(new Date('2026-12-16T10:00:00Z')).toISOString()).toBe(
      '2026-12-11T20:00:00.000Z',
    );
    const w = luandaWeek(new Date('2026-12-18T20:00:00Z'));
    expect(w.label).toBe('11/12 a 18/12/2026');
    expect(w.kind).toBe('week');
    const weekly = buildReport(logs, users, w, 0);
    expect(weekly.people[0].first).toBe('17/12 09:15');
    expect(highlights(weekly)[0]).toBe(
      'A equipa fez 5 alterações, 5 a mais do que na semana anterior. Há 4 situações para verificar e 2 tentativas de login falhadas.',
    );
    expect(renderHtml(weekly)).toContain('Relatório semanal de atividade');
  });

  it('diário sem dados continua a ter conteúdo', () => {
    const empty = buildReport([], users, luandaDay(at('12:00')), 0);
    expect(highlights(empty)).toEqual([
      'A equipa não fez alterações neste dia. Nada para verificar.',
    ]);
    const html = renderHtml(empty);
    expect(html).toContain('Relatório diário de atividade');
    expect(html).toContain('Nada a assinalar.');
    const pdf = renderPdf(empty);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('junta repetições, traduz áreas técnicas e ignora o checkout', () => {
    const r = buildReport(
      [
        {
          id: 1,
          userId: 1,
          action: 'delete',
          entity: 'Search-tags',
          entityId: '5',
          timestamp: at('17:39'),
        },
        {
          id: 2,
          userId: 1,
          action: 'delete',
          entity: 'Search-tags',
          entityId: '5',
          timestamp: at('17:39'),
        },
        {
          id: 3,
          userId: 1,
          action: 'delete',
          entity: 'Search-tags',
          entityId: '5',
          timestamp: at('17:45'),
        },
        {
          id: 4,
          userId: 1,
          action: 'create',
          entity: 'Payments',
          details: { body: { orderId: 9 } },
          timestamp: at('18:00'),
        },
      ],
      users,
      luandaDay(at('12:00')),
      null,
    );
    expect(r.sensitive).toEqual([
      {
        time: '17:39–17:45',
        who: 'Ana Silva',
        what: 'Apagou etiquetas de pesquisa #5 (3×)',
      },
    ]);
  });
});
