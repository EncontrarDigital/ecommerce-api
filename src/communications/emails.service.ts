import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { SettingsService } from '../settings/settings.service';
import { User } from '../users/models/user.entity';
import {
  COMMUNICATIONS_CONFIG,
  CommunicationsConfig,
} from './communications.config';
import { ContactsService } from './contacts.service';
import { ListQueryDto, SendEmailDto } from './dto/communications.dto';
import {
  CommunicationEmail,
  EmailStatus,
} from './models/communication-email.entity';
import {
  blockedRecipients,
  formatAddress,
  htmlToText,
  invalidRecipients,
  parseRecipients,
} from './recipients';
import { ResendClient } from './resend.client';
import { SendersService } from './senders.service';

/** Definição (tabela settings) com os domínios para onde se pode enviar; usada no staging */
export const ALLOWED_DOMAINS_SETTING =
  'Comunicação: só enviar email para estes domínios';

/** Email avulso: correspondência direta, não é campanha (sem limite de marketing nem "cancelar subscrição") */
export const MAX_DIRECT_RECIPIENTS = 50;
/** Total dos anexos antes de codificar (o Resend aceita até 40 MB já em base64) */
export const MAX_ATTACHMENTS_BYTES = 25 * 1024 * 1024;

export interface UploadedAttachment {
  originalname: string;
  mimetype?: string;
  size: number;
  buffer: Buffer;
}

/** Ordem dos estados: um evento atrasado não faz o estado andar para trás */
const STATUS_RANK: Record<EmailStatus, number> = {
  [EmailStatus.Sending]: 0,
  [EmailStatus.Sent]: 1,
  [EmailStatus.Delayed]: 1,
  [EmailStatus.Delivered]: 2,
  [EmailStatus.Opened]: 3,
  [EmailStatus.Clicked]: 4,
  [EmailStatus.Bounced]: 5,
  [EmailStatus.Complained]: 5,
  [EmailStatus.Failed]: 5,
};

const EVENT_STATUS: Record<string, EmailStatus> = {
  'email.sent': EmailStatus.Sent,
  'email.delivered': EmailStatus.Delivered,
  'email.delivery_delayed': EmailStatus.Delayed,
  'email.opened': EmailStatus.Opened,
  'email.clicked': EmailStatus.Clicked,
  'email.bounced': EmailStatus.Bounced,
  'email.complained': EmailStatus.Complained,
  'email.failed': EmailStatus.Failed,
};

@Injectable()
export class EmailsService {
  private readonly logger = new Logger(EmailsService.name);

  constructor(
    @InjectRepository(CommunicationEmail)
    private readonly repo: Repository<CommunicationEmail>,
    @Inject(COMMUNICATIONS_CONFIG)
    private readonly config: CommunicationsConfig,
    private readonly resend: ResendClient,
    private readonly senders: SendersService,
    private readonly contacts: ContactsService,
    private readonly settings: SettingsService,
  ) {}

  /** Domínios permitidos (definição no admin). Vazio = sem restrição */
  async allowedRecipientDomains(): Promise<string[]> {
    const setting = await this.settings
      .findSettingByName(ALLOWED_DOMAINS_SETTING)
      .catch(() => null);
    return (setting?.value || '')
      .split(',')
      .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean);
  }

  async send(
    dto: SendEmailDto,
    files: UploadedAttachment[] = [],
    user: User,
  ): Promise<CommunicationEmail> {
    const sender = await this.senders.getUsable(dto.senderId, user.id);

    const to = parseRecipients(dto.to);
    const cc = parseRecipients(dto.cc).filter((e) => !to.includes(e));
    const bcc = parseRecipients(dto.bcc).filter(
      (e) => !to.includes(e) && !cc.includes(e),
    );
    const all = [...to, ...cc, ...bcc];
    if (!to.length)
      throw new BadRequestException(['at least one recipient is required']);
    if (all.length > MAX_DIRECT_RECIPIENTS) {
      throw new BadRequestException([
        `at most ${MAX_DIRECT_RECIPIENTS} recipients; use a campaign for more`,
      ]);
    }
    const invalid = invalidRecipients(all);
    if (invalid.length)
      throw new BadRequestException([`invalid email: ${invalid.join(', ')}`]);
    const blocked = blockedRecipients(
      all,
      await this.allowedRecipientDomains(),
    );
    if (blocked.length) {
      throw new BadRequestException([
        `recipient not allowed in this environment: ${blocked.join(', ')}`,
      ]);
    }

    const totalBytes = files.reduce(
      (s, f) => s + (f.size || f.buffer?.length || 0),
      0,
    );
    if (totalBytes > MAX_ATTACHMENTS_BYTES)
      throw new PayloadTooLargeException(['attachments exceed 25 MB']);

    if (!this.resend.configured)
      throw new ServiceUnavailableException([
        'email sending is not configured',
      ]);

    const withSignature =
      dto.includeSignature !== false && !!sender.signatureHtml;
    const html = withSignature
      ? `${dto.html}<br><br>${sender.signatureHtml}`
      : dto.html;
    const replyTo = sender.replyTo || sender.email;
    const from = formatAddress(sender.displayName, sender.email);

    const email = await this.repo.save(
      this.repo.create({
        senderIdentityId: sender.id,
        sentByUserId: user.id,
        fromAddress: from,
        replyTo,
        to,
        cc,
        bcc,
        subject: dto.subject.trim(),
        html,
        attachments: files.map((f) => ({
          filename: f.originalname,
          contentType: f.mimetype,
          size: f.size,
        })),
        status: EmailStatus.Sending,
      }),
    );

    const result = await this.resend.send(
      {
        from,
        to,
        cc,
        bcc,
        replyTo,
        subject: email.subject,
        html,
        text: htmlToText(html),
        attachments: files.map((f) => ({
          filename: f.originalname,
          content: f.buffer,
          contentType: f.mimetype,
        })),
        tags: [{ name: 'kind', value: 'direct' }],
      },
      `direct-email-${email.id}`,
    );

    if (result.ok === true) {
      email.providerId = result.id;
      email.status = EmailStatus.Sent;
    } else {
      email.status = EmailStatus.Failed;
      email.error = result.error;
      this.logger.warn(`Direct email ${email.id} failed: ${result.error}`);
    }
    email.statusAt = new Date();
    return this.repo.save(email);
  }

  async list(query: ListQueryDto) {
    const limit = Math.min(query.limit || 50, 200);
    const page = query.page || 1;
    const qb = this.repo
      .createQueryBuilder('e')
      .select([
        'e.id',
        'e.created',
        'e.senderIdentityId',
        'e.sentByUserId',
        'e.fromAddress',
        'e.to',
        'e.cc',
        'e.subject',
        'e.attachments',
        'e.status',
        'e.statusAt',
        'e.openedAt',
        'e.error',
      ])
      .orderBy('e.created', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    const q = query.q?.trim().toLowerCase();
    if (q) {
      qb.andWhere(
        new Brackets((w) =>
          w
            .where('e.subject ILIKE :like', { like: `%${q}%` })
            .orWhere(':q = ANY(e."to")', { q })
            .orWhere(':q = ANY(e.cc)', { q }),
        ),
      );
    }
    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit };
  }

  async get(id: number): Promise<CommunicationEmail> {
    const email = await this.repo.findOne({ where: { id } });
    if (!email) throw new NotFoundException(['email not found']);
    return email;
  }

  /** Evento do webhook do Resend. Ignora emails que não são avulsos (ex.: transacionais) */
  async applyEvent(event: {
    type?: string;
    created_at?: string;
    data?: any;
  }): Promise<void> {
    const status = EVENT_STATUS[event?.type || ''];
    const providerId = event?.data?.email_id;
    if (!status || !providerId) return;
    const email = await this.repo.findOne({ where: { providerId } });
    if (!email) return;
    const at = event.created_at ? new Date(event.created_at) : new Date();
    if (status === EmailStatus.Opened && !email.openedAt) email.openedAt = at;
    if (status === EmailStatus.Clicked && !email.clickedAt)
      email.clickedAt = at;
    if (STATUS_RANK[status] >= STATUS_RANK[email.status]) {
      email.status = status;
      email.statusAt = at;
      if (status === EmailStatus.Bounced || status === EmailStatus.Failed) {
        email.error =
          event.data?.bounce?.message ||
          event.data?.failed?.reason ||
          email.error ||
          null;
      }
    }
    await this.repo.save(email);
    if (status === EmailStatus.Complained) {
      for (const address of [...email.to, ...email.cc, ...email.bcc])
        await this.contacts.markUnsubscribed(address);
    }
  }
}
