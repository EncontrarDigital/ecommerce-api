import {
  campaignEmailHtml,
  pushData,
  unsubscribeToken,
  verifyUnsubscribeToken,
} from './campaign-content';
import {
  CampaignsService,
  normalizeAudience,
  normalizeLink,
} from './campaigns.service';
import { CampaignChannel } from './models/campaign.entity';

describe('cancelar subscrição', () => {
  it('token válido devolve o destinatário; alterado ou com outra chave falha', () => {
    const t = unsubscribeToken('u:42', 's1');
    expect(verifyUnsubscribeToken(t, 's1')).toBe('u:42');
    expect(verifyUnsubscribeToken(t, 's2')).toBeNull();
    const forged = `${Buffer.from('u:43').toString('base64url')}.${t.split('.')[1]}`;
    expect(verifyUnsubscribeToken(forged, 's1')).toBeNull();
    expect(verifyUnsubscribeToken('lixo', 's1')).toBeNull();
    expect(verifyUnsubscribeToken(undefined, 's1')).toBeNull();
  });

  it('o email leva pré-cabeçalho escapado e a ligação de cancelar', () => {
    const html = campaignEmailHtml({
      html: '<p>Promo</p>',
      preheader: 'Só <hoje>',
      unsubscribeUrl: 'https://api/x?t=a&b',
    });
    expect(html).toContain('Só &lt;hoje&gt;');
    expect(html).toContain('href="https://api/x?t=a&amp;b"');
    expect(html).toContain('Cancelar subscrição');
    expect(html).toContain('<p>Promo</p>');
  });
});

describe('público e destino', () => {
  it('limpa o público', () => {
    expect(normalizeAudience({ type: 'users', userIds: ['3', 3, -1, 'x'] })).toEqual({
      type: 'users',
      userIds: [3],
    });
    expect(normalizeAudience({ type: 'contacts', tags: [' Investidor ', 'investidor'] })).toEqual({
      type: 'contacts',
      tags: ['investidor'],
    });
    expect(() => normalizeAudience({ type: 'todos' })).toThrow();
  });

  it('valida a ligação e monta os dados do push', () => {
    expect(normalizeLink({ type: 'product', id: '7' })).toEqual({ type: 'product', id: 7 });
    expect(() => normalizeLink({ type: 'url', url: 'javascript:alert(1)' })).toThrow();
    expect(normalizeLink(undefined)).toEqual({ type: 'none' });
    expect(pushData(5, { type: 'product', id: 7 })).toEqual({
      campaignId: '5',
      type: 'product',
      id: '7',
      url: '',
    });
  });
});

describe('CampaignsService', () => {
  const service = new CampaignsService(
    {} as any, {} as any, {} as any, {} as any,
    {} as any,
    { configured: true } as any,
    {} as any, {} as any, {} as any,
  );

  it('conta por canal respeitando o consentimento e o dispositivo', () => {
    const counts = service.countChannels(
      [
        { key: 'u:1', userId: 1, email: 'a@x.com', emailOk: true, pushOk: true, hasDevice: true },
        { key: 'u:2', userId: 2, email: 'b@x.com', emailOk: false, pushOk: true, hasDevice: false },
        { key: 'u:3', userId: 3, email: 'c@x.com', emailOk: true, pushOk: false, hasDevice: true },
        { key: 'c:1', contactId: 1, email: 'd@x.com', emailOk: true, pushOk: false, hasDevice: false },
      ],
      [CampaignChannel.Push, CampaignChannel.Inbox, CampaignChannel.Email],
    );
    expect(counts).toMatchObject({ push: 1, inbox: 2, email: 3, people: 4 });
  });

  it('não deixa enviar sem o conteúdo de cada canal', () => {
    const base: any = {
      channels: [CampaignChannel.Push],
      audience: { type: 'customers' },
      pushTitle: 'T',
      pushBody: '',
    };
    expect(() => service.validateForSend(base)).toThrow();
    expect(() => service.validateForSend({ ...base, pushBody: 'B' })).not.toThrow();
    expect(() =>
      service.validateForSend({ ...base, pushBody: 'B', audience: { type: 'contacts' } }),
    ).toThrow();
    expect(() =>
      service.validateForSend({
        ...base,
        channels: [CampaignChannel.Email],
        emailSubject: 'S',
        emailHtml: '<p></p>',
      }),
    ).toThrow();
  });
});

import { nextRun, normalizeRecurrence } from './recurrence';

describe('repetição (hora de Luanda, UTC+1)', () => {
  const at = (iso: string) => new Date(iso);

  it('diário: hoje se ainda não passou, senão amanhã', () => {
    const r = normalizeRecurrence({ freq: 'daily', time: '10:00' });
    // 08:00 Luanda = 07:00Z → hoje às 10:00 Luanda = 09:00Z
    expect(nextRun(r, at('2026-12-19T07:00:00Z'))!.toISOString()).toBe('2026-12-19T09:00:00.000Z');
    expect(nextRun(r, at('2026-12-19T09:00:00Z'))!.toISOString()).toBe('2026-12-20T09:00:00.000Z');
  });

  it('semanal no dia da semana certo', () => {
    // 19/12/2026 é sábado; sexta (5) às 21:00 → 25/12 20:00Z
    const r = normalizeRecurrence({ freq: 'weekly', time: '21:00', weekday: 5 });
    expect(nextRun(r, at('2026-12-19T12:00:00Z'))!.toISOString()).toBe('2026-12-25T20:00:00.000Z');
  });

  it('mensal e data de fim', () => {
    const r = normalizeRecurrence({ freq: 'monthly', time: '09:30', monthday: 5, until: '2027-01-31' });
    expect(nextRun(r, at('2026-12-19T12:00:00Z'))!.toISOString()).toBe('2027-01-05T08:30:00.000Z');
    expect(nextRun(r, at('2027-01-06T00:00:00Z'))).toBeNull();
  });

  it('recusa valores inválidos', () => {
    expect(() => normalizeRecurrence({ freq: 'hourly', time: '10:00' })).toThrow();
    expect(() => normalizeRecurrence({ freq: 'daily', time: '25:00' })).toThrow();
    expect(() => normalizeRecurrence({ freq: 'monthly', time: '10:00', monthday: 31 })).toThrow();
  });
});
