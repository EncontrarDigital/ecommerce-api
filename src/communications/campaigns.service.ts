import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { FcmService } from '../notifications/fcm.service';
import {
  Notification,
  NotificationType,
} from '../notifications/models/notification.entity';
import { SettingsService } from '../settings/settings.service';
import { User } from '../users/models/user.entity';
import {
  campaignEmailHtml,
  pushData,
  unsubscribeToken,
} from './campaign-content';
import {
  COMMUNICATIONS_CONFIG,
  CommunicationsConfig,
} from './communications.config';
import { SenderIdentity } from './models/sender-identity.entity';
import { CampaignDto, CampaignListQueryDto } from './dto/campaigns.dto';
import { EmailsService } from './emails.service';
import {
  Campaign,
  CampaignAudience,
  CampaignChannel,
  CampaignKind,
  CampaignLink,
  CampaignStatus,
} from './models/campaign.entity';
import {
  CampaignDelivery,
  DeliveryStatus,
} from './models/campaign-delivery.entity';
import { blockedRecipients, htmlToText } from './recipients';
import { ResendClient } from './resend.client';
import { nextRun, normalizeRecurrence } from './recurrence';

/** Definição (tabela settings) com o remetente das campanhas */
export const CAMPAIGN_SENDER_SETTING = 'Comunicação: remetente das campanhas';
export const DEFAULT_CAMPAIGN_SENDER =
  'Encontrar Shopping <novidades@news.encontrarshopping.com>';

const PUSH_BATCH = 200;
const INBOX_BATCH = 500;
const EMAIL_BATCH = 100;
/** O Resend aceita 2 pedidos por segundo por defeito */
const EMAIL_PAUSE_MS = 600;
/** Cada passagem trata uma campanha durante no máximo este tempo e larga-a para a próxima */
const TICK_BUDGET_MS = 45_000;
const LEASE = `interval '3 minutes'`;
/** Limite de marketing: a mesma pessoa não recebe mais de 1 email (ou 1 push) de campanha neste intervalo */
const FREQUENCY_CAP = `interval '20 hours'`;
const EDITABLE = [CampaignStatus.Draft, CampaignStatus.Scheduled, CampaignStatus.Recurring];

export interface AudienceRecipient {
  key: string;
  userId?: number;
  contactId?: number;
  email?: string | null;
  name?: string | null;
  emailOk: boolean;
  pushOk: boolean;
  hasDevice: boolean;
}

export interface AudienceCounts {
  people: number;
  push: number;
  inbox: number;
  email: number;
  /** Fora dos destinos permitidos neste ambiente (staging) */
  blocked: number;
}

/** Erros pensados para o admin mostrar (mensagens curtas e estáveis) */
const bad = (msg: string) => new BadRequestException([msg]);

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);
  private ticking = false;
  private hasIsDeleted?: Promise<boolean>;

  constructor(
    @InjectRepository(Campaign)
    private readonly repo: Repository<Campaign>,
    @InjectRepository(CampaignDelivery)
    private readonly deliveries: Repository<CampaignDelivery>,
    @InjectRepository(Notification)
    private readonly notifications: Repository<Notification>,
    private readonly dataSource: DataSource,
    @Inject(COMMUNICATIONS_CONFIG)
    private readonly config: CommunicationsConfig,
    private readonly resend: ResendClient,
    private readonly fcm: FcmService,
    private readonly emails: EmailsService,
    private readonly settings: SettingsService,
    @InjectRepository(SenderIdentity)
    private readonly senders: Repository<SenderIdentity>,
  ) {}

  // ---------- CRUD ----------

  async list(query: CampaignListQueryDto) {
    const limit = Math.min(query.limit || 50, 200);
    const page = query.page || 1;
    const qb = this.repo
      .createQueryBuilder('c')
      .orderBy('c.created', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (query.parentId) qb.andWhere('c.parentId = :pid', { pid: query.parentId });
    else qb.andWhere('c.parentId IS NULL');
    if (query.status) qb.andWhere('c.status = :status', { status: query.status });
    const q = query.q?.trim();
    if (q) qb.andWhere('c.name ILIKE :q', { q: `%${q}%` });
    const [items, total] = await qb.getManyAndCount();
    const stats = await this.statsFor(items.map((c) => c.id), !query.parentId);
    return {
      items: items.map((c) => ({ ...c, stats: stats[c.id] || {} })),
      total,
      page,
      limit,
    };
  }

  async get(id: number): Promise<Campaign> {
    const c = await this.repo.findOne({ where: { id } });
    if (!c) throw new NotFoundException(['campaign not found']);
    return c;
  }

  async create(dto: CampaignDto, user: User): Promise<Campaign> {
    const c = this.repo.create({
      status: CampaignStatus.Draft,
      createdByUserId: user.id,
    });
    this.apply(c, dto);
    return this.repo.save(c);
  }

  /** Novo rascunho com o mesmo conteúdo (para reenviar uma campanha já enviada) */
  async duplicate(id: number, user: User): Promise<Campaign> {
    const src = await this.get(id);
    const base = (src.name || 'Campanha').replace(/ \(cópia( \d+)?\)$/, '');
    return this.create(
      {
        name: `${base} (cópia)`.slice(0, 160),
        kind: src.kind,
        channels: [...(src.channels || [])],
        audience: JSON.parse(JSON.stringify(src.audience || { type: 'customers' })),
        link: JSON.parse(JSON.stringify(src.link || { type: 'none' })),
        pushTitle: src.pushTitle,
        pushBody: src.pushBody,
        pushImageUrl: src.pushImageUrl,
        emailSubject: src.emailSubject,
        emailPreheader: src.emailPreheader,
        emailHtml: src.emailHtml,
      },
      user,
    );
  }

  async update(id: number, dto: CampaignDto): Promise<Campaign> {
    const c = await this.get(id);
    if (!EDITABLE.includes(c.status)) throw bad('campaign already sent');
    this.apply(c, dto);
    // Numa campanha que se repete, as alterações valem para as próximas execuções
    if (c.status === CampaignStatus.Recurring) this.validateForSend(c);
    // Editar uma agendada volta a rascunho: tem de ser agendada outra vez de propósito
    if (c.status === CampaignStatus.Scheduled) {
      c.status = CampaignStatus.Draft;
      c.scheduledAt = null;
    }
    return this.repo.save(c);
  }

  async remove(id: number): Promise<void> {
    const c = await this.get(id);
    if (c.status !== CampaignStatus.Draft) throw bad('only drafts can be deleted');
    await this.repo.delete({ id });
  }

  private apply(c: Campaign, dto: CampaignDto) {
    if (dto.name !== undefined) c.name = dto.name.trim();
    if (dto.kind !== undefined) c.kind = dto.kind;
    if (dto.channels !== undefined)
      c.channels = [...new Set(dto.channels)] as CampaignChannel[];
    if (dto.audience !== undefined) c.audience = normalizeAudience(dto.audience);
    if (dto.link !== undefined) c.link = normalizeLink(dto.link);
    if (dto.pushTitle !== undefined) c.pushTitle = dto.pushTitle?.trim() || null;
    if (dto.pushBody !== undefined) c.pushBody = dto.pushBody?.trim() || null;
    if (dto.pushImageUrl !== undefined)
      c.pushImageUrl = dto.pushImageUrl?.trim() || null;
    if (dto.emailSubject !== undefined)
      c.emailSubject = dto.emailSubject?.trim() || null;
    if (dto.emailPreheader !== undefined)
      c.emailPreheader = dto.emailPreheader?.trim() || null;
    if (dto.emailHtml !== undefined) c.emailHtml = dto.emailHtml || null;
  }

  /** Conteúdo completo para os canais escolhidos; lança um erro legível se faltar algo */
  validateForSend(c: Campaign) {
    if (!c.channels?.length) throw bad('choose at least one channel');
    const needsPush =
      c.channels.includes(CampaignChannel.Push) ||
      c.channels.includes(CampaignChannel.Inbox);
    if (needsPush && (!c.pushTitle || !c.pushBody))
      throw bad('push title and text are required');
    if (c.channels.includes(CampaignChannel.Email)) {
      if (!c.emailSubject || !htmlToText(c.emailHtml || '').trim())
        throw bad('email subject and content are required');
      if (!this.resend.configured)
        throw new ServiceUnavailableException(['email sending is not configured']);
    }
    if (c.audience.type === 'contacts' && needsPush)
      throw bad('external contacts only receive email');
    if (c.audience.type === 'users' && !c.audience.userIds?.length)
      throw bad('choose at least one user');
  }

  // ---------- Público ----------

  private isDeletedColumn(): Promise<boolean> {
    if (!this.hasIsDeleted) {
      this.hasIsDeleted = this.dataSource
        .query(
          `SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_deleted' LIMIT 1`,
        )
        .then((r: any[]) => r.length > 0)
        .catch(() => false);
    }
    return this.hasIsDeleted;
  }

  /** Destinatários do público, já com o consentimento por canal e o limite do ambiente aplicado */
  async resolveAudience(
    audience: CampaignAudience,
  ): Promise<{ recipients: AudienceRecipient[]; blocked: number }> {
    let rows: AudienceRecipient[] = [];
    if (audience.type === 'contacts') {
      const tags = audience.tags || [];
      const list: any[] = await this.dataSource.query(
        `SELECT id, email, name FROM marketing_contacts
          WHERE "unsubscribedAt" IS NULL ${tags.length ? 'AND tags && $1::text[]' : ''}
          ORDER BY id`,
        tags.length ? [tags] : [],
      );
      rows = list.map((r) => ({
        key: `c:${r.id}`,
        contactId: r.id,
        email: r.email,
        name: r.name,
        emailOk: true,
        pushOk: false,
        hasDevice: false,
      }));
    } else {
      const where: string[] = [];
      const params: any[] = [];
      if (audience.type === 'customers') where.push(`u.role = 'customer'`);
      else if (audience.type === 'shops') where.push(`u.role = 'shoper'`);
      else {
        params.push(audience.userIds || []);
        where.push(`u.id = ANY($1::int[]) AND u.role <> 'disabled'`);
      }
      if (await this.isDeletedColumn())
        where.push('COALESCE(u.is_deleted, false) = false');
      const list: any[] = await this.dataSource.query(
        `SELECT u.id, u.email, TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS name,
                COALESCE(p.email, true) AS "emailOk",
                COALESCE(p.push, true) AS "pushOk",
                EXISTS (SELECT 1 FROM device_tokens t WHERE t.user_id = u.id AND t.is_active) AS "hasDevice"
           FROM users u
           LEFT JOIN marketing_preferences p ON p."userId" = u.id
          WHERE ${where.join(' AND ')}
          ORDER BY u.id`,
        params,
      );
      rows = list.map((r) => ({
        key: `u:${r.id}`,
        userId: r.id,
        email: r.email,
        name: r.name || null,
        emailOk: !!r.emailOk,
        pushOk: !!r.pushOk,
        hasDevice: !!r.hasDevice,
      }));
    }
    // Staging: só quem tem email nos destinos permitidos (vale para todos os canais)
    const allowed = await this.emails.allowedRecipientDomains();
    if (!allowed.length) return { recipients: rows, blocked: 0 };
    const kept = rows.filter(
      (r) => r.email && !blockedRecipients([r.email.toLowerCase()], allowed).length,
    );
    return { recipients: kept, blocked: rows.length - kept.length };
  }

  countChannels(
    recipients: AudienceRecipient[],
    channels: CampaignChannel[],
  ): AudienceCounts {
    const has = (ch: CampaignChannel) => channels.includes(ch);
    let push = 0;
    let inbox = 0;
    let email = 0;
    const people = new Set<string>();
    for (const r of recipients) {
      let reached = false;
      if (has(CampaignChannel.Push) && r.userId && r.pushOk && r.hasDevice) {
        push++;
        reached = true;
      }
      if (has(CampaignChannel.Inbox) && r.userId && r.pushOk) {
        inbox++;
        reached = true;
      }
      if (has(CampaignChannel.Email) && r.email && r.emailOk) {
        email++;
        reached = true;
      }
      if (reached) people.add(r.key);
    }
    return { people: people.size, push, inbox, email, blocked: 0 };
  }

  async preview(audience: CampaignAudience, channels: CampaignChannel[]) {
    const a = normalizeAudience(audience);
    const { recipients, blocked } = await this.resolveAudience(a);
    const counts = this.countChannels(recipients, channels || []);
    return {
      ...counts,
      blocked,
      total: recipients.length,
      sample: recipients.slice(0, 5).map((r) => r.name || r.email),
    };
  }

  // ---------- Envio ----------

  async sendTest(id: number, user: User) {
    const c = await this.get(id);
    this.validateForSend(c);
    const result: Record<string, string> = {};
    const allowed = await this.emails.allowedRecipientDomains();

    if (c.channels.includes(CampaignChannel.Inbox)) {
      await this.notifications.insert({
        title: `[Teste] ${c.pushTitle}`,
        message: c.pushBody,
        type: NotificationType.PROMOTION,
        relatedEntityId: c.link?.id ?? null,
        actionUrl: c.link?.type === 'url' ? c.link.url : null,
        user: { id: user.id } as User,
      } as any);
      result.inbox = 'sent';
    }
    if (c.channels.includes(CampaignChannel.Push)) {
      const tokens: any[] = await this.dataSource.query(
        `SELECT token FROM device_tokens WHERE user_id = $1 AND is_active`,
        [user.id],
      );
      if (!tokens.length) result.push = 'no device';
      else {
        const r = await this.fcm.sendCampaign(
          tokens.map((t) => t.token),
          {
            title: `[Teste] ${c.pushTitle}`,
            body: c.pushBody,
            imageUrl: c.pushImageUrl,
            data: pushData(c.id, c.link),
          },
        );
        const errors = [...new Set((r || []).filter((x) => !x.ok).map((x) => x.error || 'erro'))];
        if (errors.length) this.logger.warn(`Teste de push da campanha ${c.id}: ${errors.join(' | ')}`);
        result.push = !r
          ? 'push not configured'
          : `${r.filter((x) => x.ok).length}/${tokens.length} devices` +
            (errors.length ? ` (${errors.join('; ').slice(0, 200)})` : '');
      }
    }
    if (c.channels.includes(CampaignChannel.Email)) {
      if (!user.email) result.email = 'no email';
      else if (blockedRecipients([user.email.toLowerCase()], allowed).length)
        result.email = 'not allowed in this environment';
      else {
        const sender = await this.senderInfo();
        const r = await this.resend.send({
          from: sender.from,
          replyTo: sender.replyTo || undefined,
          to: [user.email],
          subject: `[Teste] ${c.emailSubject}`,
          html: campaignEmailHtml({ html: c.emailHtml, preheader: c.emailPreheader }),
          text: htmlToText(c.emailHtml),
          tags: [{ name: 'kind', value: 'campaign-test' }],
        });
        result.email = r.ok === true ? 'sent' : r.error;
      }
    }
    return { to: user.email, result };
  }

  /** Enviar já (sem data) ou agendar */
  async send(
    id: number,
    user: User,
    scheduledAt?: string | null,
    recurrence?: Record<string, any> | null,
  ) {
    const c = await this.get(id);
    if (!EDITABLE.includes(c.status)) throw bad('campaign already sent');
    this.validateForSend(c);
    if (recurrence) {
      let rec;
      try {
        rec = normalizeRecurrence(recurrence);
      } catch (e) {
        throw bad(e.message);
      }
      const first = nextRun(rec, new Date());
      if (!first) throw bad('recurrence already ended');
      c.status = CampaignStatus.Recurring;
      c.recurrence = rec;
      c.nextRunAt = first;
      c.scheduledAt = null;
      c.sentByUserId = user.id;
      return this.repo.save(c);
    }
    const at = scheduledAt ? new Date(scheduledAt) : null;
    if (at && isNaN(at.getTime())) throw bad('invalid date');
    c.sentByUserId = user.id;
    if (at && at.getTime() > Date.now() + 60_000) {
      c.status = CampaignStatus.Scheduled;
      c.scheduledAt = at;
      await this.repo.save(c);
      return c;
    }
    c.status = CampaignStatus.Sending;
    c.scheduledAt = null;
    c.startedAt = new Date();
    await this.repo.save(c);
    // Começa já nesta réplica; o temporizador continua se for grande
    setImmediate(() =>
      this.process(c.id).catch((e) =>
        this.logger.error(`Campaign ${c.id}: ${e?.message}`),
      ),
    );
    return c;
  }

  async cancel(id: number) {
    const c = await this.get(id);
    if (
      ![CampaignStatus.Scheduled, CampaignStatus.Sending, CampaignStatus.Recurring].includes(
        c.status,
      )
    )
      throw bad('campaign is not scheduled or sending');
    c.status = CampaignStatus.Cancelled;
    c.nextRunAt = null;
    c.finishedAt = new Date();
    await this.repo.save(c);
    await this.deliveries.update(
      { campaignId: id, status: DeliveryStatus.Queued },
      { status: DeliveryStatus.Cancelled },
    );
    return c;
  }

  /** Remetente das campanhas e o endereço de resposta (do remetente registado com o mesmo email) */
  async senderInfo(): Promise<{ from: string; replyTo: string | null }> {
    const from = await this.campaignSender();
    const email = (from.match(/<([^>]+)>/)?.[1] || from).trim().toLowerCase();
    const identity = this.senders
      ? await this.senders.findOne({ where: { email, active: true } }).catch(() => null)
      : null;
    return { from, replyTo: identity?.replyTo || null };
  }

  private async campaignSender(): Promise<string> {
    const s = await this.settings
      .findSettingByName(CAMPAIGN_SENDER_SETTING)
      .catch(() => null);
    return (s?.value || '').trim() || DEFAULT_CAMPAIGN_SENDER;
  }

  /** Temporizador em todas as réplicas: agendadas que chegaram à hora e campanhas a meio */
  @Interval(15_000)
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.dataSource.query(
        `UPDATE campaigns SET status = 'sending', "startedAt" = now(), updated = now()
          WHERE status = 'scheduled' AND "scheduledAt" <= now()`,
      );
      await this.fireRecurring();
      // Entregas presas (réplica caiu a meio): não reenviar, marcar como falhadas
      await this.dataSource.query(
        `UPDATE campaign_deliveries SET status = 'failed', error = 'interrompido', updated = now()
          WHERE status = 'processing' AND updated < now() - interval '15 minutes'`,
      );
      const rows: any[] = await this.dataSource.query(
        `SELECT id FROM campaigns WHERE status = 'sending' ORDER BY id`,
      );
      for (const r of rows) await this.process(r.id);
    } catch (e) {
      // Sem as tabelas (migração por correr) não há nada a fazer
      if (!/does not exist/.test(e?.message || ''))
        this.logger.error(`Campaign tick: ${e?.message}`);
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Campanhas que se repetem e chegaram à hora: cada execução é uma campanha filha
   * (cópia do conteúdo) que segue o envio normal. Só uma réplica avança cada execução.
   */
  private async fireRecurring() {
    const due: any[] = await this.dataSource.query(
      `SELECT id, "nextRunAt" FROM campaigns WHERE status = 'recurring' AND "nextRunAt" <= now()`,
    );
    for (const row of due) {
      const c = await this.repo.findOne({ where: { id: row.id } });
      if (!c?.recurrence) continue;
      // Saltar execuções perdidas (API parada): a próxima é sempre depois de agora
      const next = nextRun(c.recurrence, new Date());
      const res: any = await this.dataSource.query(
        `UPDATE campaigns
            SET "nextRunAt" = $2,
                status = CASE WHEN $2::timestamptz IS NULL THEN 'sent' ELSE status END,
                "finishedAt" = CASE WHEN $2::timestamptz IS NULL THEN now() ELSE "finishedAt" END,
                updated = now()
          WHERE id = $1 AND status = 'recurring' AND "nextRunAt" = $3
          RETURNING id`,
        [c.id, next, row.nextRunAt],
      );
      const won = Array.isArray(res?.[0]) ? res[0] : res;
      if (!Array.isArray(won) || !won.length) continue;
      const stamp = new Date(Date.now() + 3600_000).toISOString().slice(0, 16).replace('T', ' ');
      const child = await this.repo.save(
        this.repo.create({
          name: `${c.name} · ${stamp.slice(8, 10)}/${stamp.slice(5, 7)} ${stamp.slice(11)}`.slice(0, 160),
          kind: c.kind,
          channels: c.channels,
          audience: c.audience,
          pushTitle: c.pushTitle,
          pushBody: c.pushBody,
          pushImageUrl: c.pushImageUrl,
          link: c.link,
          emailSubject: c.emailSubject,
          emailPreheader: c.emailPreheader,
          emailHtml: c.emailHtml,
          status: CampaignStatus.Sending,
          startedAt: new Date(),
          parentId: c.id,
          createdByUserId: c.createdByUserId,
          sentByUserId: c.sentByUserId,
        }),
      );
      this.logger.log(`Recurring campaign ${c.id}: run ${child.id}`);
    }
  }

  /** Só uma réplica de cada vez trata a campanha (prazo renovado a cada lote) */
  private async lease(id: number, first = false): Promise<boolean> {
    const res: any = await this.dataSource.query(
      `UPDATE campaigns SET "lockedUntil" = now() + ${LEASE}
        WHERE id = $1 AND status = 'sending'
          ${first ? `AND ("lockedUntil" IS NULL OR "lockedUntil" < now())` : ''}
        RETURNING id`,
      [id],
    );
    const list = Array.isArray(res?.[0]) ? res[0] : res;
    return Array.isArray(list) && list.length > 0;
  }

  async process(id: number): Promise<void> {
    if (!(await this.lease(id, true))) return;
    const started = Date.now();
    try {
      const c = await this.repo
        .createQueryBuilder('c')
        .addSelect('c.enqueuedAt')
        .where('c.id = :id', { id })
        .getOne();
      if (!c) return;
      if (!c.enqueuedAt) await this.enqueue(c);

      const steps: [CampaignChannel, (c: Campaign) => Promise<number>][] = [
        [CampaignChannel.Inbox, (x) => this.runInbox(x)],
        [CampaignChannel.Push, (x) => this.runPush(x)],
        [CampaignChannel.Email, (x) => this.runEmail(x)],
      ];
      for (const [channel, run] of steps) {
        if (!c.channels.includes(channel)) continue;
        while (Date.now() - started < TICK_BUDGET_MS) {
          if (!(await this.lease(id))) return; // cancelada entretanto
          if ((await run(c)) === 0) break;
        }
      }
      const left = await this.deliveries.count({
        where: {
          campaignId: id,
          status: In([DeliveryStatus.Queued, DeliveryStatus.Processing]),
        },
      });
      if (!left) {
        await this.dataSource.query(
          `UPDATE campaigns SET status = 'sent', "finishedAt" = now(), updated = now()
            WHERE id = $1 AND status = 'sending'`,
          [id],
        );
      }
    } catch (e) {
      this.logger.error(`Campaign ${id} failed: ${e?.message}`);
      await this.dataSource.query(
        `UPDATE campaigns SET error = $2, updated = now() WHERE id = $1`,
        [id, String(e?.message || e).slice(0, 1000)],
      );
    } finally {
      await this.dataSource.query(
        `UPDATE campaigns SET "lockedUntil" = NULL WHERE id = $1`,
        [id],
      );
    }
  }

  /** Público → uma linha por pessoa e canal (repetir não duplica) */
  private async enqueue(c: Campaign) {
    const { recipients } = await this.resolveAudience(c.audience);
    const rows: Partial<CampaignDelivery>[] = [];
    for (const r of recipients) {
      const base = {
        campaignId: c.id,
        recipientKey: r.key,
        userId: r.userId ?? null,
        contactId: r.contactId ?? null,
        email: r.email ?? null,
      };
      if (c.channels.includes(CampaignChannel.Push) && r.userId && r.pushOk && r.hasDevice)
        rows.push({ ...base, channel: CampaignChannel.Push });
      if (c.channels.includes(CampaignChannel.Inbox) && r.userId && r.pushOk)
        rows.push({ ...base, channel: CampaignChannel.Inbox });
      if (c.channels.includes(CampaignChannel.Email) && r.email && r.emailOk)
        rows.push({ ...base, channel: CampaignChannel.Email });
    }
    // Limite de frequência (não se aplica a mensagens diretas): quem já recebeu
    // um email/push de outra campanha nas últimas horas fica como "saltado"
    if (c.kind !== CampaignKind.Direct && rows.length) {
      const recent: any[] = await this.dataSource.query(
        `SELECT DISTINCT channel, "recipientKey" FROM campaign_deliveries
          WHERE "campaignId" <> $1 AND channel IN ('email', 'push')
            AND status IN ('sent', 'delivered', 'opened', 'clicked')
            AND "sentAt" > now() - ${FREQUENCY_CAP}`,
        [c.id],
      );
      const capped = new Set(recent.map((r) => `${r.channel}|${r.recipientKey}`));
      for (const r of rows) {
        if (capped.has(`${r.channel}|${r.recipientKey}`)) {
          r.status = DeliveryStatus.Skipped;
          r.error = 'limite diário de marketing';
        }
      }
    }
    for (let i = 0; i < rows.length; i += 1000) {
      await this.deliveries
        .createQueryBuilder()
        .insert()
        .values(rows.slice(i, i + 1000))
        .orIgnore()
        .execute();
    }
    await this.dataSource.query(
      `UPDATE campaigns SET "enqueuedAt" = now() WHERE id = $1`,
      [c.id],
    );
    c.enqueuedAt = new Date();
  }

  /** Reserva um lote de entregas na fila (marcadas como "processing") */
  private async claim(
    campaignId: number,
    channel: CampaignChannel,
    limit: number,
  ): Promise<CampaignDelivery[]> {
    const res: any = await this.dataSource.query(
      `UPDATE campaign_deliveries SET status = 'processing', updated = now()
        WHERE id IN (
          SELECT id FROM campaign_deliveries
           WHERE "campaignId" = $1 AND channel = $2 AND status = 'queued'
           ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
        RETURNING id, "userId", "contactId", email, "recipientKey"`,
      [campaignId, channel, limit],
    );
    const list = Array.isArray(res?.[0]) ? res[0] : res;
    return (list || []) as CampaignDelivery[];
  }

  private async mark(
    ids: string[],
    status: DeliveryStatus,
    extra: { error?: string | null } = {},
  ) {
    if (!ids.length) return;
    await this.dataSource.query(
      `UPDATE campaign_deliveries
          SET status = $2::varchar, error = $3::text,
              "sentAt" = CASE WHEN $2::varchar = 'sent' THEN now() ELSE "sentAt" END, updated = now()
        WHERE id = ANY($1::bigint[])`,
      [ids, status, extra.error ?? null],
    );
  }

  private async runInbox(c: Campaign): Promise<number> {
    const batch = await this.claim(c.id, CampaignChannel.Inbox, INBOX_BATCH);
    if (!batch.length) return 0;
    await this.notifications.insert(
      batch.map(
        (d) =>
          ({
            title: c.pushTitle,
            message: c.pushBody,
            type: NotificationType.PROMOTION,
            relatedEntityId: c.link?.id ?? null,
            actionUrl: c.link?.type === 'url' ? c.link.url : null,
            user: { id: d.userId } as User,
          } as any),
      ),
    );
    await this.mark(batch.map((d) => String(d.id)), DeliveryStatus.Sent);
    return batch.length;
  }

  private async runPush(c: Campaign): Promise<number> {
    const batch = await this.claim(c.id, CampaignChannel.Push, PUSH_BATCH);
    if (!batch.length) return 0;
    const tokens: { token: string; userId: number }[] = await this.dataSource.query(
      `SELECT token, user_id AS "userId" FROM device_tokens
        WHERE is_active AND user_id = ANY($1::int[])`,
      [batch.map((d) => d.userId)],
    );
    const okUsers = new Set<number>();
    const invalid: string[] = [];
    let lastError = '';
    for (let i = 0; i < tokens.length; i += 500) {
      const chunk = tokens.slice(i, i + 500);
      const res = await this.fcm.sendCampaign(
        chunk.map((t) => t.token),
        {
          title: c.pushTitle,
          body: c.pushBody,
          imageUrl: c.pushImageUrl,
          data: pushData(c.id, c.link),
        },
      );
      if (!res) {
        lastError = 'push not configured';
        break;
      }
      res.forEach((r, idx) => {
        if (r.ok) okUsers.add(chunk[idx].userId);
        else {
          lastError = r.error || lastError;
          if (r.invalid) invalid.push(chunk[idx].token);
        }
      });
    }
    if (invalid.length)
      await this.dataSource.query(
        `UPDATE device_tokens SET is_active = false WHERE token = ANY($1::text[])`,
        [invalid],
      );
    const sent = batch.filter((d) => okUsers.has(d.userId));
    const failed = batch.filter((d) => !okUsers.has(d.userId));
    await this.mark(sent.map((d) => String(d.id)), DeliveryStatus.Sent);
    await this.mark(failed.map((d) => String(d.id)), DeliveryStatus.Failed, {
      error: lastError || 'no active device',
    });
    return batch.length;
  }

  private async runEmail(c: Campaign): Promise<number> {
    const batch = await this.claim(c.id, CampaignChannel.Email, EMAIL_BATCH);
    if (!batch.length) return 0;
    const { from, replyTo } = await this.senderInfo();
    const reason =
      c.audience.type === 'contacts'
        ? 'Recebeste este email porque estás na lista de contactos da Encontrar Shopping.'
        : c.audience.type === 'shops'
        ? 'Recebeste este email porque és parceiro da Encontrar Shopping.'
        : 'Recebeste este email porque és cliente da Encontrar Shopping.';
    const text = htmlToText(c.emailHtml || '');
    const reqs = batch.map((d) => {
      const url = `${this.config.publicApiUrl}/communications/unsubscribe?t=${unsubscribeToken(
        d.recipientKey,
        this.config.unsubscribeSecret,
      )}`;
      return {
        from,
        replyTo: replyTo || undefined,
        to: [d.email],
        subject: c.emailSubject,
        html: campaignEmailHtml({
          html: c.emailHtml,
          preheader: c.emailPreheader,
          unsubscribeUrl: url,
          reason,
        }),
        text: `${text}\n\nCancelar subscrição: ${url}`,
        headers: {
          'List-Unsubscribe': `<${url}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
        tags: [
          { name: 'kind', value: 'campaign' },
          { name: 'campaign', value: String(c.id) },
        ],
      };
    });
    const res = await this.resend.sendBatch(
      reqs,
      `campaign-${c.id}-${batch[0].id}-${batch.length}`,
    );
    if (res.ok === true) {
      const ids = res.ids;
      for (let i = 0; i < batch.length; i++) {
        await this.dataSource.query(
          `UPDATE campaign_deliveries SET status = 'sent', "providerId" = $2, "sentAt" = now(), updated = now()
            WHERE id = $1`,
          [batch[i].id, ids[i]],
        );
      }
    } else {
      await this.mark(batch.map((d) => String(d.id)), DeliveryStatus.Failed, {
        error: res.error,
      });
    }
    await new Promise((r) => setTimeout(r, EMAIL_PAUSE_MS));
    return batch.length;
  }

  // ---------- Resultados ----------

  /** Totais por canal e estado. Com rollup, uma campanha que se repete soma as execuções */
  async statsFor(ids: number[], rollup = false) {
    if (!ids.length) return {} as Record<number, any>;
    const rows: any[] = rollup
      ? await this.dataSource.query(
          `SELECT COALESCE(c."parentId", c.id) AS id, d.channel, d.status, COUNT(*)::int AS n
             FROM campaign_deliveries d JOIN campaigns c ON c.id = d."campaignId"
            WHERE c.id = ANY($1::int[]) OR c."parentId" = ANY($1::int[])
            GROUP BY 1, 2, 3`,
          [ids],
        )
      : await this.dataSource.query(
          `SELECT "campaignId" AS id, channel, status, COUNT(*)::int AS n
             FROM campaign_deliveries WHERE "campaignId" = ANY($1::int[])
            GROUP BY 1, 2, 3`,
          [ids],
        );
    const out: Record<number, Record<string, Record<string, number>>> = {};
    for (const r of rows) {
      out[r.id] = out[r.id] || {};
      out[r.id][r.channel] = out[r.id][r.channel] || {};
      out[r.id][r.channel][r.status] = r.n;
    }
    return out;
  }

  async stats(id: number) {
    const c = await this.get(id);
    const byChannel = (await this.statsFor([id], !c.parentId))[id] || {};
    const failures: any[] = await this.dataSource.query(
      `SELECT channel, email, error, COUNT(*)::int AS n FROM campaign_deliveries
        WHERE "campaignId" IN (SELECT id FROM campaigns WHERE id = $1 OR "parentId" = $1)
          AND status IN ('failed', 'bounced', 'complained')
        GROUP BY 1, 2, 3 ORDER BY n DESC LIMIT 20`,
      [id],
    );
    // Execuções de uma campanha que se repete (as mais recentes primeiro)
    const runs = await this.repo.find({
      where: { parentId: id },
      order: { created: 'DESC' },
      take: 60,
    });
    const runStats = await this.statsFor(runs.map((r) => r.id));
    return {
      campaign: c,
      byChannel,
      failures,
      runs: runs.map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        stats: runStats[r.id] || {},
      })),
    };
  }

  // ---------- Webhook e cancelamento da subscrição ----------

  /** Eventos do Resend para emails de campanha. Devolução definitiva ou queixa tira a pessoa do marketing */
  async applyEmailEvent(event: { type?: string; created_at?: string; data?: any }) {
    const providerId = event?.data?.email_id;
    const map: Record<string, DeliveryStatus> = {
      'email.delivered': DeliveryStatus.Delivered,
      'email.opened': DeliveryStatus.Opened,
      'email.clicked': DeliveryStatus.Clicked,
      'email.bounced': DeliveryStatus.Bounced,
      'email.complained': DeliveryStatus.Complained,
      'email.failed': DeliveryStatus.Failed,
    };
    const status = map[event?.type || ''];
    if (!providerId || !status) return;
    const d = await this.deliveries.findOne({ where: { providerId } });
    if (!d) return;
    const rank: Record<string, number> = {
      sent: 1, delivered: 2, opened: 3, clicked: 4, bounced: 5, complained: 5, failed: 5,
    };
    const at = event.created_at ? new Date(event.created_at) : new Date();
    if (status === DeliveryStatus.Opened && !d.openedAt) d.openedAt = at;
    if (status === DeliveryStatus.Clicked && !d.clickedAt) d.clickedAt = at;
    if ((rank[status] || 0) >= (rank[d.status] || 0)) {
      d.status = status;
      if (status === DeliveryStatus.Bounced || status === DeliveryStatus.Failed)
        d.error = event.data?.bounce?.message || event.data?.failed?.reason || d.error || null;
    }
    await this.deliveries.save(d);
    const hardBounce =
      status === DeliveryStatus.Bounced &&
      String(event.data?.bounce?.type || '').toLowerCase() !== 'transient';
    if (status === DeliveryStatus.Complained || hardBounce)
      await this.unsubscribe(d.recipientKey, status === DeliveryStatus.Complained ? 'complaint' : 'bounce');
  }

  /** Tira do email de marketing (u:<id> ou c:<id>). O transacional continua a sair */
  async unsubscribe(recipientKey: string, source = 'unsubscribe'): Promise<boolean> {
    const [kind, raw] = recipientKey.split(':');
    const id = Number(raw);
    if (!Number.isInteger(id)) return false;
    if (kind === 'u') {
      await this.dataSource.query(
        `INSERT INTO marketing_preferences ("userId", email, "emailSource", updated)
         VALUES ($1, false, $2, now())
         ON CONFLICT ("userId") DO UPDATE SET email = false, "emailSource" = $2, updated = now()`,
        [id, source],
      );
      return true;
    }
    if (kind === 'c') {
      await this.dataSource.query(
        `UPDATE marketing_contacts SET "unsubscribedAt" = COALESCE("unsubscribedAt", now()) WHERE id = $1`,
        [id],
      );
      return true;
    }
    return false;
  }
}

/** Público só com campos conhecidos e ids/etiquetas limpos */
export function normalizeAudience(a: any): CampaignAudience {
  const type = ['customers', 'shops', 'users', 'contacts'].includes(a?.type)
    ? a.type
    : null;
  if (!type) throw bad('invalid audience');
  const out: CampaignAudience = { type };
  if (type === 'users') {
    out.userIds = [
      ...new Set(
        (Array.isArray(a.userIds) ? a.userIds : [])
          .map((x: any) => Number(x))
          .filter((x: number) => Number.isInteger(x) && x > 0),
      ),
    ].slice(0, 5000) as number[];
  }
  if (type === 'contacts') {
    out.tags = [
      ...new Set(
        (Array.isArray(a.tags) ? a.tags : [])
          .map((t: any) => String(t).trim().toLowerCase())
          .filter(Boolean),
      ),
    ] as string[];
  }
  return out;
}

export function normalizeLink(l: any): CampaignLink {
  const type = ['none', 'product', 'promotion', 'category', 'url'].includes(l?.type)
    ? l.type
    : 'none';
  if (type === 'none') return { type };
  if (type === 'url') {
    const url = String(l.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) throw bad('invalid link url');
    return { type, url };
  }
  const id = Number(l.id);
  if (!Number.isInteger(id) || id <= 0) throw bad('invalid link id');
  return { type, id };
}

export { CampaignKind };
