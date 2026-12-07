import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Order } from '../../sales/orders/models/order.entity';

export enum PaymentTransactionStatus {
  /** Criada localmente, ainda sem resposta da WiPay */
  Created = 'created',
  /** Checkout aberto na WiPay, à espera do callback */
  Pending = 'pending',
  Accepted = 'accepted',
  Rejected = 'rejected',
  /** Sem callback dentro do tempo; um callback tardio ainda é processado */
  Expired = 'expired',
  /** A WiPay recusou o pedido (erro de validação/autenticação/rede) */
  Error = 'error',
}

export enum PaymentTransactionType {
  Payment = 'payment',
  Refund = 'refund',
}

/** Guarda valores monetários como numeric(14,2) e expõe-nos como string ("1234.50") */
const moneyTransformer = {
  to: (value?: string | number | null) => (value === undefined || value === null ? value : String(value)),
  from: (value?: string | null) => (value === null || value === undefined ? value : Number(value).toFixed(2)),
};

@Entity('payment_transactions')
export class PaymentTransaction {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Index()
  @ManyToOne(() => Order, { onDelete: 'CASCADE', nullable: false })
  order: Order;

  @Column()
  orderId: number;

  @Column({ type: 'varchar', length: 20, default: 'wipay' })
  provider: string;

  @Column({ type: 'varchar', length: 10, default: PaymentTransactionType.Payment })
  type: PaymentTransactionType;

  /** reference_id enviado à WiPay (único por tentativa) */
  @Column({ type: 'varchar', length: 64, unique: true })
  referenceId: string;

  /** Token público para a página de estado do website (não expõe o id da encomenda) */
  @Column({ type: 'uuid', unique: true })
  publicToken: string;

  /** id da transação na WiPay (chega no callback) */
  @Column({ type: 'varchar', length: 64, nullable: true, unique: true })
  providerTransactionId?: string | null;

  @Column({ type: 'int', nullable: true })
  parentTransactionId?: number | null;

  @Index()
  @Column({ type: 'varchar', length: 20, default: PaymentTransactionStatus.Created })
  status: PaymentTransactionStatus;

  @Column({ type: 'varchar', length: 10, nullable: true })
  statusReason?: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  processor?: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  amount: string;

  @Column({ type: 'varchar', length: 3, default: 'aoa' })
  currency: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  customer?: string | null;

  @Column({ type: 'text', nullable: true })
  checkoutUrl?: string | null;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finalizedAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  requestError?: string | null;

  @Column({ type: 'jsonb', nullable: true })
  callbackPayload?: Record<string, unknown> | null;

  @Column({ type: 'int', default: 0 })
  callbackCount: number;

  /** Precisa de intervenção no Admin (ex.: pago depois de cancelada, valor diferente, pagamento duplicado) */
  @Column({ type: 'boolean', default: false })
  needsReview: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  reviewReason?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt?: Date | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  resolvedBy?: string | null;

  @Column({ type: 'text', nullable: true })
  resolutionNote?: string | null;
}
