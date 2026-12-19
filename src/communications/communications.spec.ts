import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac } from 'crypto';
import { communicationsConfigFactory } from './communications.config';
import { parseCsv } from './csv';
import { EmailsService } from './emails.service';
import {
  CommunicationEmail,
  EmailStatus,
} from './models/communication-email.entity';
import {
  blockedRecipients,
  formatAddress,
  htmlToText,
  parseRecipients,
} from './recipients';
import { ResendClient } from './resend.client';
import { SendersService } from './senders.service';

describe('recipients', () => {
  it('separa, limpa e tira repetidos', () => {
    expect(
      parseRecipients('A@x.com, b@y.com; "Ana" <c@z.com>\na@x.com'),
    ).toEqual(['a@x.com', 'b@y.com', 'c@z.com']);
    expect(parseRecipients(['a@x.com', 'b@y.com,c@z.com'])).toEqual([
      'a@x.com',
      'b@y.com',
      'c@z.com',
    ]);
    expect(parseRecipients(undefined)).toEqual([]);
  });

  it('só restringe domínios quando há lista (staging)', () => {
    expect(
      blockedRecipients(['a@encontrarshopping.com', 'b@gmail.com'], []),
    ).toEqual([]);
    expect(
      blockedRecipients(
        ['a@encontrarshopping.com', 'b@gmail.com'],
        ['encontrarshopping.com'],
      ),
    ).toEqual(['b@gmail.com']);
    expect(
      blockedRecipients(
        ['a@encontrarshopping.com', 'b@gmail.com', 'c@gmail.com'],
        ['encontrarshopping.com', 'b@gmail.com'],
      ),
    ).toEqual(['c@gmail.com']);
  });

  it('formata o remetente e converte HTML em texto', () => {
    expect(formatAddress('Grécio Diogo', 'g@x.com')).toBe(
      '"Grécio Diogo" <g@x.com>',
    );
    expect(formatAddress('', 'g@x.com')).toBe('g@x.com');
    expect(htmlToText('<p>Olá &amp; bem-vindo</p><ul><li>Um</li></ul>')).toBe(
      'Olá & bem-vindo\n- Um',
    );
  });
});

describe('parseCsv', () => {
  it('lê vírgulas ou ponto e vírgula, aspas e BOM', () => {
    expect(
      parseCsv('\uFEFFemail,name\r\na@x.com,"Silva, Ana"\r\n\r\n'),
    ).toEqual([
      ['email', 'name'],
      ['a@x.com', 'Silva, Ana'],
    ]);
    expect(parseCsv('email;empresa\nb@y.com;"Fundo ""A"""')).toEqual([
      ['email', 'empresa'],
      ['b@y.com', 'Fundo "A"'],
    ]);
  });
});

describe('ResendClient.verifyWebhook', () => {
  const secretBytes = Buffer.from('segredo-de-teste-123');
  const config = {
    ...communicationsConfigFactory({}),
    resendWebhookSecret: `whsec_${secretBytes.toString('base64')}`,
  };
  const client = new ResendClient(config);
  const body = Buffer.from('{"type":"email.delivered"}');
  const sign = (id: string, ts: string, raw: Buffer) =>
    'v1,' +
    createHmac('sha256', secretBytes)
      .update(`${id}.${ts}.${raw.toString('utf8')}`)
      .digest('base64');

  it('aceita a assinatura certa e recusa as outras', () => {
    const now = 1_800_000_000;
    const ts = String(now);
    expect(
      client.verifyWebhook(
        body,
        {
          id: 'msg_1',
          timestamp: ts,
          signature: `v1,xxx ${sign('msg_1', ts, body)}`,
        },
        now,
      ),
    ).toBe(true);
    expect(
      client.verifyWebhook(
        Buffer.from('{}'),
        { id: 'msg_1', timestamp: ts, signature: sign('msg_1', ts, body) },
        now,
      ),
    ).toBe(false);
    expect(
      client.verifyWebhook(
        body,
        { id: 'msg_1', timestamp: ts, signature: sign('msg_1', ts, body) },
        now + 600,
      ),
    ).toBe(false);
    expect(
      new ResendClient(communicationsConfigFactory({})).verifyWebhook(
        body,
        { id: 'a', timestamp: ts, signature: 'v1,a' },
        now,
      ),
    ).toBe(false);
  });
});

describe('EmailsService', () => {
  const sender = {
    id: 1,
    email: 'grecio.diogo@encontrarshopping.com',
    displayName: 'Grécio Diogo',
    replyTo: null,
    signatureHtml: '<p>Assinatura</p>',
    allowedUserIds: [7],
    active: true,
  };
  const user = { id: 7 } as any;

  function setup(
    opts: { configured?: boolean; domains?: string[]; sendResult?: any } = {},
  ) {
    const saved: CommunicationEmail[] = [];
    const repo: any = {
      create: (x: any) => ({ ...x }),
      save: jest.fn(async (x: any) => {
        if (!x.id) x.id = saved.length + 1;
        saved.push({ ...x });
        return x;
      }),
      findOne: jest.fn(),
    };
    const resend: any = {
      configured: opts.configured ?? true,
      send: jest.fn(async () => opts.sendResult ?? { ok: true, id: 're_123' }),
    };
    const senders: any = {
      getUsable: jest.fn(async (id: number, userId: number) => {
        if (!sender.allowedUserIds.includes(userId))
          throw new ForbiddenException();
        return sender;
      }),
    };
    const contacts: any = { markUnsubscribed: jest.fn() };
    const config = communicationsConfigFactory({});
    const settings: any = {
      findSettingByName: jest.fn(async () => ({
        value: (opts.domains || []).join(', '),
      })),
    };
    const service = new EmailsService(
      repo,
      config,
      resend,
      senders,
      contacts,
      settings,
    );
    return { service, repo, resend, contacts };
  }

  const dto = {
    senderId: 1,
    to: 'investidor@fundo.com',
    subject: 'Relatório',
    html: '<p>Olá</p>',
  } as any;

  it('envia com a assinatura, responder para o próprio e regista o id do Resend', async () => {
    const { service, resend } = setup();
    const file = {
      originalname: 'r.pdf',
      mimetype: 'application/pdf',
      size: 3,
      buffer: Buffer.from('abc'),
    };
    const email = await service.send(
      { ...dto, cc: 'socio@fundo.com, investidor@fundo.com' },
      [file],
      user,
    );
    const req = resend.send.mock.calls[0][0];
    expect(req.from).toBe(
      '"Grécio Diogo" <grecio.diogo@encontrarshopping.com>',
    );
    expect(req.replyTo).toBe('grecio.diogo@encontrarshopping.com');
    expect(req.cc).toEqual(['socio@fundo.com']);
    expect(req.html).toContain('Assinatura');
    expect(req.attachments[0].filename).toBe('r.pdf');
    expect(resend.send.mock.calls[0][1]).toBe(`direct-email-${email.id}`);
    expect(email.status).toBe(EmailStatus.Sent);
    expect(email.providerId).toBe('re_123');
    expect(email.attachments).toEqual([
      { filename: 'r.pdf', contentType: 'application/pdf', size: 3 },
    ]);
  });

  it('sem assinatura quando pedido', async () => {
    const { service, resend } = setup();
    await service.send({ ...dto, includeSignature: false }, [], user);
    expect(resend.send.mock.calls[0][0].html).toBe('<p>Olá</p>');
  });

  it('recusa remetente de outra pessoa', async () => {
    const { service, resend } = setup();
    await expect(
      service.send(dto, [], { id: 99 } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('recusa destinatários inválidos, a mais ou fora do domínio no staging', async () => {
    const { service } = setup({ domains: ['encontrarshopping.com'] });
    await expect(
      service.send({ ...dto, to: 'nao-e-email' }, [], user),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.send(dto, [], user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const many = Array.from(
      { length: 51 },
      (_, i) => `p${i}@encontrarshopping.com`,
    ).join(',');
    await expect(
      service.send({ ...dto, to: many }, [], user),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('503 quando o Resend não está configurado', async () => {
    const { service } = setup({ configured: false });
    await expect(service.send(dto, [], user)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('falha do Resend fica registada', async () => {
    const { service } = setup({
      sendResult: { ok: false, status: 422, error: 'domain not verified' },
    });
    const email = await service.send(dto, [], user);
    expect(email.status).toBe(EmailStatus.Failed);
    expect(email.error).toBe('domain not verified');
  });

  it('eventos do webhook não fazem o estado andar para trás e a queixa tira das comunicações', async () => {
    const { service, repo, contacts } = setup();
    const email: any = {
      id: 1,
      providerId: 're_1',
      status: EmailStatus.Opened,
      to: ['a@x.com'],
      cc: [],
      bcc: [],
    };
    repo.findOne.mockResolvedValue(email);
    await service.applyEvent({
      type: 'email.delivered',
      created_at: '2026-12-19T10:00:00Z',
      data: { email_id: 're_1' },
    });
    expect(email.status).toBe(EmailStatus.Opened);
    await service.applyEvent({
      type: 'email.clicked',
      data: { email_id: 're_1' },
    });
    expect(email.status).toBe(EmailStatus.Clicked);
    expect(email.clickedAt).toBeInstanceOf(Date);
    await service.applyEvent({
      type: 'email.complained',
      data: { email_id: 're_1' },
    });
    expect(email.status).toBe(EmailStatus.Complained);
    expect(contacts.markUnsubscribed).toHaveBeenCalledWith('a@x.com');
    repo.findOne.mockResolvedValue(null);
    await expect(
      service.applyEvent({
        type: 'email.delivered',
        data: { email_id: 'outro' },
      }),
    ).resolves.toBeUndefined();
  });
});

describe('SendersService.update', () => {
  const rows = [
    { id: 1, email: 'a@encontrarshopping.com', displayName: 'A', allowedUserIds: [] },
    { id: 2, email: 'b@encontrarshopping.com', displayName: 'B', allowedUserIds: [] },
  ];
  const repo: any = {
    findOne: jest.fn(async ({ where }: any) =>
      rows.find((r) => (where.id ? r.id === where.id : r.email === where.email)) || null,
    ),
    save: jest.fn(async (x: any) => x),
  };
  const service = new SendersService(repo);

  it('muda o email do remetente', async () => {
    const s = await service.update(1, { email: ' Geral@EncontrarShopping.com ' } as any);
    expect(s.email).toBe('geral@encontrarshopping.com');
  });

  it('recusa um email que já é de outro remetente', async () => {
    await expect(
      service.update(1, { email: 'b@encontrarshopping.com' } as any),
    ).rejects.toThrow();
  });
});
