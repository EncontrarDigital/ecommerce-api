import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { promisify } from 'util';
import { RedisClient } from 'redis';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import { NotificationsService } from '../../notifications/notification.service';
import { NotificationType } from '../../notifications/models/notification.entity';
import { Role } from '../../users/models/role.enum';
import { User } from '../../users/models/user.entity';
import { Product } from './models/product.entity';
import { ApprovalStatus } from './product-approval';

const NOTIFY_KEY = 'products:approval:last-notified';
const NOTIFY_LOCK = 'products:approval:notify-lock';

/**
 * Aprovação de produtos criados por lojistas (no admin via Nest ou no Partner via Core).
 * O aviso às equipas é feito aqui, por cron, para cobrir também os produtos criados no Core.
 */
@Injectable()
export class ProductApprovalService {
  private readonly logger = new Logger(ProductApprovalService.name);
  private readonly redisGet: (k: string) => Promise<string | null>;
  private readonly redisSet: (...a: any[]) => Promise<string | null>;

  constructor(
    @InjectRepository(Product) private products: Repository<Product>,
    private notifications: NotificationsService,
    @Inject(REDIS_CLIENT) redis: RedisClient,
  ) {
    this.redisGet = promisify(redis.get).bind(redis) as any;
    this.redisSet = promisify(redis.set).bind(redis) as any;
  }

  async list(status: ApprovalStatus = 'pending') {
    if (!['pending', 'rejected', 'approved'].includes(status)) throw new BadRequestException('Estado inválido');
    const rows = await this.products.find({
      where: { approvalStatus: status },
      relations: ['shop', 'photos'],
      order: { created: 'ASC' },
      take: 500,
    });
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      price: p.price,
      purchasePrice: p.purchasePrice,
      stock: p.stock,
      visible: p.visible,
      created: p.created,
      shop: p.shop ? { id: p.shop.id, name: (p.shop as any).shopName ?? (p.shop as any).name } : null,
      photoId: p.photos?.[0]?.id ?? null,
      approvalStatus: p.approvalStatus,
      rejectionReason: p.rejectionReason ?? null,
    }));
  }

  async count() {
    return { pending: await this.products.count({ where: { approvalStatus: 'pending' } }) };
  }

  async decide(ids: number[], action: 'approve' | 'reject', user: User, reason?: string) {
    const clean = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!clean.length) throw new BadRequestException('Escolhe pelo menos um produto');
    if (clean.length > 500) throw new BadRequestException('No máximo 500 de cada vez');
    const why = (reason || '').trim();
    if (action === 'reject' && !why) throw new BadRequestException('Indica o motivo da rejeição');
    if (why.length > 500) throw new BadRequestException('O motivo tem no máximo 500 caracteres');

    const res = await this.products.update(
      { id: In(clean) },
      action === 'approve'
        ? { approvalStatus: 'approved', rejectionReason: null, approvedById: user.id, approvedAt: new Date() }
        : { approvalStatus: 'rejected', rejectionReason: why, approvedById: user.id, approvedAt: new Date() },
    );
    this.logger.log(`${user.email} ${action === 'approve' ? 'aprovou' : 'rejeitou'} ${res.affected} produto(s): ${clean.join(',')}`);
    return { updated: res.affected ?? 0 };
  }

  /** De 10 em 10 minutos: se entraram produtos novos por aprovar, avisa admins e managers (um aviso por lote). */
  @Cron('*/10 * * * *')
  async notifyNewPending() {
    try {
      const locked = (await this.redisSet(NOTIFY_LOCK, '1', 'EX', 300, 'NX')) === 'OK';
      if (!locked) return;
      const last = await this.redisGet(NOTIFY_KEY);
      const since = last ? new Date(last) : new Date(Date.now() - 10 * 60 * 1000);
      const now = new Date();
      const fresh = await this.products
        .createQueryBuilder('p')
        .where("p.approval_status = 'pending'")
        .andWhere('p.created > :since', { since })
        .getCount();
      await this.redisSet(NOTIFY_KEY, now.toISOString());
      if (!fresh) return;
      const total = (await this.count()).pending;
      for (const role of [Role.Admin, Role.Manager]) {
        await this.notifications.notifyUsersByRole({
          role,
          title: `${fresh} ${fresh === 1 ? 'produto novo' : 'produtos novos'} por aprovar`,
          message: `Há ${total} ${total === 1 ? 'produto' : 'produtos'} à espera de aprovação. Só aparecem no website e nas apps depois de aprovados.`,
          type: NotificationType.PRODUCT,
          actionUrl: '/catalog/products?aprovar=1',
        });
      }
    } catch (e: any) {
      this.logger.warn(`Aviso de produtos por aprovar falhou: ${e.message}`);
    }
  }
}
