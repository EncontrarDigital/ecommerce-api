import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import { Order } from './models/order.entity';
import { OrderStatus } from './models/order-status.enum';
import { OrdersService } from './orders.service';
import { NotificationsService } from '../../notifications/notification.service';
import { NotificationType } from '../../notifications/models/notification.entity';
import { Role } from '../../users/models/role.enum';
import { UsersService } from '../../users/users.service';
import { MailService } from '../../mail/mail.service';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** Lembretes à equipa: cada nível só é enviado uma vez por encomenda */
const LEVELS = [
  { key: '30m', after: 30 * MIN, label: 'há 30 min', nightQuiet: true },
  { key: '2h', after: 2 * HOUR, label: 'há 2 h', nightQuiet: true },
  { key: '24h', after: 24 * HOUR, label: 'há mais de 24 h', nightQuiet: false },
];
/** Entregue → concluída sem intervenção */
export const AUTO_CLOSE_DELIVERED_MS = 48 * HOUR;
const SLA_LOCK = 74_729_002;

/** Hora de Luanda (UTC+1) */
const luandaHour = (d = new Date()) => (d.getUTCHours() + 1) % 24;

/**
 * Gestão das encomendas pendentes (fase 1, a equipa Encontrar aceita):
 * lembretes que sobem de nível (30 min, 2 h, 24 h; os dois primeiros não tocam de noite),
 * resumo diário às 08:00 e fecho automático das entregues ao fim de 48 h. Nunca cancela sozinho.
 */
@Injectable()
export class OrderSlaService {
  private readonly logger = new Logger(OrderSlaService.name);
  private setNx$?: (...args: any[]) => Promise<string | null>;

  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly dataSource: DataSource,
    private readonly ordersService: OrdersService,
    private readonly notifications: NotificationsService,
    private readonly users: UsersService,
    private readonly mail: MailService,
    @Optional() @Inject(REDIS_CLIENT) redis?: RedisClient,
  ) {
    if (redis) this.setNx$ = promisify(redis.set).bind(redis) as any;
  }

  /** Encomendas à espera da equipa (sem as que aguardam pagamento online) */
  private actionable() {
    return this.orders
      .createQueryBuilder('o')
      .leftJoin('o.payment', 'p')
      .where('o.status = :pending', { pending: OrderStatus.Pending })
      .andWhere(`COALESCE(p."paymentStatus", '') <> 'awaiting_payment'`);
  }

  /** Assumidas sem decisão: 30 min → lembrete a quem assumiu; 2 h → toda a equipa */
  private async remindClaimed(now: number) {
    const claimed = await this.actionable()
      .andWhere('o.claimed_at IS NOT NULL')
      .andWhere('o.claimed_at < :t', { t: new Date(now - 30 * MIN) })
      .select(['o.id', 'o.order_number', 'o.fullName', 'o.claimedAt', 'o.claimedById', 'o.claimedByName'])
      .getMany();
    for (const o of claimed) {
      const age = now - new Date(o.claimedAt as Date).getTime();
      const num = o.order_number ?? '#' + o.id;
      // a chave inclui a hora em que foi assumida: se alguém a passar para si, os prazos recomeçam
      const stamp = new Date(o.claimedAt as Date).getTime();
      if (age >= 2 * HOUR) {
        if (!(await this.markSent(o.id, `claimed2h:${stamp}`))) continue;
        for (const role of [Role.Admin, Role.Manager]) {
          await this.notifications
            .notifyUsersByRole({
              role,
              title: `Encomenda ${num} em validação há mais de 2 h`,
              message: `${o.claimedByName || 'Alguém'} assumiu e ainda não decidiu. Ajude a abrir ou cancelar.`,
              type: NotificationType.ORDER,
              relatedEntityId: o.id,
              actionUrl: `/sales/orders/${o.id}`,
            } as any)
            .catch(() => undefined);
        }
      } else if (o.claimedById) {
        if (!(await this.markSent(o.id, `claimed30m:${stamp}`))) continue;
        await this.notifications
          .createNotification({
            userId: o.claimedById,
            title: `Encomenda ${num}: falta decidir`,
            message: `Assumiu-a há 30 min. Abra ou cancele a encomenda (${o.fullName}).`,
            type: NotificationType.ORDER,
            relatedEntityId: o.id,
            actionUrl: `/sales/orders/${o.id}`,
          } as any)
          .catch(() => undefined);
      }
    }
  }

  @Cron('*/5 * * * *', { name: 'orders-sla' })
  async run(): Promise<void> {
    if (process.env.ORDERS_SLA_ENABLED === 'false') return;
    await this.withLock(async () => {
      await this.remind();
      await this.autoCloseDelivered();
    });
  }

  /** Resumo diário às 08:00 de Luanda (07:00 UTC) */
  @Cron('0 7 * * *', { name: 'orders-sla-digest' })
  async digest(): Promise<void> {
    if (process.env.ORDERS_SLA_ENABLED === 'false') return;
    await this.withLock(async () => {
      const cutoff = new Date(Date.now() - 24 * HOUR);
      const stale = await this.actionable()
        .andWhere('COALESCE(o.status_changed_at, o.created) < :cutoff', { cutoff })
        .orderBy('o.created', 'ASC')
        .getMany();
      if (!stale.length) return;

      const lines = stale.map((o) => {
        const days = Math.floor((Date.now() - new Date(o.created).getTime()) / (24 * HOUR));
        return `• ${o.order_number ?? '#' + o.id} — ${o.fullName}, ${o.contactPhone} — ${days} dia(s)`;
      });
      const title = `${stale.length} ${stale.length === 1 ? 'encomenda parada' : 'encomendas paradas'} há mais de 24 h`;
      for (const role of [Role.Admin, Role.Manager]) {
        await this.notifications
          .notifyUsersByRole({
            role,
            title,
            message: 'Abra a fila de encomendas e contacte a loja ou o cliente.',
            type: NotificationType.ORDER,
            actionUrl: '/sales/orders?fila=1',
          })
          .catch((e: Error) => this.logger.warn(`Resumo diário (sino) falhou: ${e.message}`));
        const recipients = (await this.users.findUsersByRole(role).catch(() => null)) || [];
        for (const u of recipients) {
          if (!u.email) continue;
          await this.mail
            .sendMailWithAttachment({
              to: u.email,
              subject: `Encontrar: ${title}`,
              text: `Bom dia,\n\n${title}:\n\n${lines.join('\n')}\n\nFila: /sales/orders?fila=1 no painel de administração.\n`,
              attachments: [],
            })
            .catch(() => undefined);
        }
      }
    });
  }

  private async remind() {
    if (!this.setNx$) return; // sem Redis não há como evitar repetições: não envia
    const now = Date.now();
    const quiet = luandaHour() < 7 || luandaHour() >= 22;
    await this.remindClaimed(now);
    const candidates = await this.actionable()
      .andWhere('o.claimed_at IS NULL')
      .andWhere('COALESCE(o.status_changed_at, o.created) < :t', { t: new Date(now - LEVELS[0].after) })
      .select(['o.id', 'o.order_number', 'o.fullName', 'o.created', 'o.statusChangedAt'])
      .getMany();

    for (const o of candidates) {
      const since = new Date(o.statusChangedAt ?? o.created).getTime();
      const age = now - since;
      // nível mais alto atingido; os de baixo ficam marcados como enviados
      const reached = LEVELS.filter((l) => age >= l.after);
      const top = reached[reached.length - 1];
      if (!top || (quiet && top.nightQuiet)) continue;
      const fresh = await this.markSent(o.id, top.key);
      for (const l of reached.slice(0, -1)) await this.markSent(o.id, l.key);
      if (!fresh) continue;

      const urgent = top.key === '24h';
      for (const role of [Role.Admin, Role.Manager]) {
        await this.notifications
          .notifyUsersByRole({
            role,
            title: `${urgent ? 'Urgente: e' : 'E'}ncomenda ${o.order_number ?? '#' + o.id} por aceitar ${top.label}`,
            message: `${o.fullName} está à espera. Confirme com a loja e mude o estado da encomenda.`,
            type: NotificationType.ORDER,
            relatedEntityId: o.id,
            actionUrl: `/sales/orders/${o.id}`,
          } as any)
          .catch((e: Error) => this.logger.warn(`Lembrete da encomenda ${o.id} falhou: ${e.message}`));
      }
    }
  }

  /** Entregue há 48 h sem problemas → concluída */
  private async autoCloseDelivered() {
    const cutoff = new Date(Date.now() - AUTO_CLOSE_DELIVERED_MS);
    const delivered = await this.orders
      .createQueryBuilder('o')
      .where('o.status = :st', { st: OrderStatus.Delivered })
      .andWhere('COALESCE(o.status_changed_at, o.updated) < :cutoff', { cutoff })
      .select(['o.id'])
      .getMany();
    for (const { id } of delivered) {
      try {
        await this.ordersService.updateOrder(id, { status: OrderStatus.Confirmed } as any);
        this.logger.log(`Encomenda ${id} concluída automaticamente (entregue há mais de 48 h)`);
      } catch (e: any) {
        this.logger.warn(`Fecho automático da encomenda ${id} falhou: ${e.message}`);
      }
    }
  }

  private async markSent(orderId: number, level: string): Promise<boolean> {
    try {
      return (await this.setNx$!(`orders:sla:${orderId}:${level}`, '1', 'PX', 45 * 24 * HOUR, 'NX')) === 'OK';
    } catch {
      return false;
    }
  }

  private async withLock(fn: () => Promise<void>) {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const [{ locked }] = await runner.query('SELECT pg_try_advisory_lock($1) AS locked', [SLA_LOCK]);
      if (!locked) return;
      try {
        await fn();
      } finally {
        await runner.query('SELECT pg_advisory_unlock($1)', [SLA_LOCK]);
      }
    } catch (e: any) {
      this.logger.error(`Gestão de pendentes falhou: ${e.message}`);
    } finally {
      await runner.release();
    }
  }
}
