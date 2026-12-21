import { visibleActorName } from '../../super-admin/super-admin';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PaymentTransaction, PaymentTransactionStatus } from '../models/payment-transaction.entity';
import { PaymentTransactionFilterDto } from './dto/payment-transaction-filter.dto';

export interface PaymentTransactionAdminView {
  id: number;
  created: Date;
  orderId: number;
  orderNumber?: string;
  customerName?: string;
  referenceId: string;
  providerTransactionId?: string | null;
  status: PaymentTransactionStatus;
  statusReason?: string | null;
  processor?: string | null;
  amount: string;
  currency: string;
  customer?: string | null;
  finalizedAt?: Date | null;
  callbackCount: number;
  requestError?: string | null;
  needsReview: boolean;
  reviewReason?: string | null;
  resolvedAt?: Date | null;
  resolvedBy?: string | null;
  resolutionNote?: string | null;
}

export interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  perPage: number;
}

@Injectable()
export class PaymentsAdminService {
  constructor(
    @InjectRepository(PaymentTransaction)
    private readonly transactions: Repository<PaymentTransaction>,
  ) {}

  async list(filters: PaymentTransactionFilterDto): Promise<Paginated<PaymentTransactionAdminView>> {
    const page = Math.max(1, filters.page || 1);
    const perPage = Math.min(100, Math.max(1, filters.perPage || 25));
    const qb = this.transactions
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.order', 'o')
      .orderBy('t.created', 'DESC')
      .skip((page - 1) * perPage)
      .take(perPage);

    if (filters.status) qb.andWhere('t.status = :status', { status: filters.status });
    if (filters.needsReview !== undefined) qb.andWhere('t.needsReview = :nr', { nr: filters.needsReview });
    if (filters.orderId) qb.andWhere('t.orderId = :orderId', { orderId: filters.orderId });
    if (filters.search) {
      qb.andWhere('(t.referenceId ILIKE :q OR o.order_number ILIKE :q OR o.fullName ILIKE :q)', {
        q: `%${filters.search.trim()}%`,
      });
    }

    const [rows, total] = await qb.getManyAndCount();
    return { data: rows.map((t) => this.toView(t)), total, page, perPage };
  }

  async forOrder(orderId: number): Promise<PaymentTransactionAdminView[]> {
    const rows = await this.transactions.find({
      where: { orderId },
      relations: ['order'],
      order: { created: 'ASC' },
    });
    return rows.map((t) => this.toView(t));
  }

  /** Fecha um alerta "precisa de revisão" depois de tratado (ex.: reembolso feito no portal da WiPay) */
  async resolve(id: number, note: string, user?: { email?: string; firstName?: string } | null) {
    const text = (note || '').trim();
    if (text.length < 3) throw new BadRequestException(['resolution note is required']);
    const tx = await this.transactions.findOne({ where: { id }, relations: ['order'] });
    if (!tx) throw new NotFoundException(['payment transaction not found']);
    if (!tx.needsReview) throw new BadRequestException(['transaction does not need review']);

    await this.transactions.update(id, {
      needsReview: false,
      resolvedAt: new Date(),
      resolvedBy: visibleActorName(user, user?.email || user?.firstName || 'admin').slice(0, 120),
      resolutionNote: text.slice(0, 1000),
    });
    const updated = await this.transactions.findOne({ where: { id }, relations: ['order'] });
    return this.toView(updated as PaymentTransaction);
  }

  async reviewCount(): Promise<{ needsReview: number }> {
    return { needsReview: await this.transactions.count({ where: { needsReview: true } }) };
  }

  private toView(t: PaymentTransaction): PaymentTransactionAdminView {
    return {
      id: t.id,
      created: t.created,
      orderId: t.orderId,
      orderNumber: t.order?.order_number,
      customerName: t.order?.fullName,
      referenceId: t.referenceId,
      providerTransactionId: t.providerTransactionId,
      status: t.status,
      statusReason: t.statusReason,
      processor: t.processor,
      amount: t.amount,
      currency: t.currency,
      customer: t.customer,
      finalizedAt: t.finalizedAt,
      callbackCount: t.callbackCount,
      requestError: t.requestError,
      needsReview: t.needsReview,
      reviewReason: t.reviewReason,
      resolvedAt: t.resolvedAt,
      resolvedBy: t.resolvedBy,
      resolutionNote: t.resolutionNote,
    };
  }
}
