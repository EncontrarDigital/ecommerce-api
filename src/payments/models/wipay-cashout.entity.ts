import { Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Order } from '../../sales/orders/models/order.entity';
import { PaymentTransaction } from './payment-transaction.entity';

export enum CashoutKind {
  /** Para o IBAN da empresa (configurado em WIPAY_COMPANY_IBAN) */
  Withdrawal = 'withdrawal',
  /** Reembolso de um pagamento online, para o IBAN do cliente */
  Refund = 'refund',
}

export enum CashoutStatus {
  /** Aceite pela WiPay (202), à espera do callback */
  Requested = 'requested',
  /** O dinheiro foi enviado (2000) */
  Accepted = 'accepted',
  /** O banco recusou (3000): nada foi enviado */
  Rejected = 'rejected',
  /** O processador falhou (5000): confirmar no portal antes de repetir */
  Failed = 'failed',
  /** A WiPay recusou o pedido (4xx): nada foi criado */
  Error = 'error',
  /** Sem resposta da WiPay (timeout/5xx): pode ter sido criado; confirmar no portal */
  Unknown = 'unknown',
}

/** Estados que contam como dinheiro enviado ou a caminho (limite diário e valor reembolsável) */
export const CASHOUT_COMMITTED_STATUSES = [CashoutStatus.Requested, CashoutStatus.Accepted, CashoutStatus.Unknown];

const moneyTransformer = {
  to: (value?: string | number | null) => (value === undefined || value === null ? value : String(value)),
  from: (value?: string | null) => (value === null || value === undefined ? value : Number(value).toFixed(2)),
};

@Entity('wipay_cashouts')
export class WipayCashout {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Column({ type: 'varchar', length: 12 })
  kind: CashoutKind;

  @Column({ type: 'varchar', length: 64, unique: true })
  referenceId: string;

  @Column({ type: 'varchar', length: 64, nullable: true, unique: true })
  providerCashoutId?: string | null;

  @ManyToOne(() => Order, { onDelete: 'SET NULL', nullable: true })
  order?: Order | null;

  @Index()
  @Column({ type: 'int', nullable: true })
  orderId?: number | null;

  @ManyToOne(() => PaymentTransaction, { onDelete: 'SET NULL', nullable: true })
  paymentTransaction?: PaymentTransaction | null;

  @Index()
  @Column({ type: 'int', nullable: true })
  paymentTransactionId?: number | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: moneyTransformer })
  amount: string;

  /** IBAN normalizado (AO06 + 21 dígitos); o Admin mostra-o mascarado */
  @Column({ type: 'varchar', length: 34 })
  iban: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  beneficiaryName?: string | null;

  @Column({ type: 'varchar', length: 12, default: CashoutStatus.Requested })
  status: CashoutStatus;

  @Column({ type: 'varchar', length: 10, nullable: true })
  statusReason?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  statusAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  requestError?: string | null;

  @Column({ type: 'jsonb', nullable: true })
  callbackPayload?: Record<string, unknown> | null;

  @Column({ type: 'int', default: 0 })
  callbackCount: number;

  @Column({ type: 'varchar', length: 120, nullable: true })
  requestedBy?: string | null;

  @Column({ type: 'text', nullable: true })
  note?: string | null;
}
