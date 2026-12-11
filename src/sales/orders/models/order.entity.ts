import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../../users/models/user.entity';
import { OrderStatus } from './order-status.enum';
import { OrderItem } from './order-item.entity';
import { OrderDelivery } from './order-delivery.entity';
import { OrderPayment } from './order-payment.entity';
import { Return } from '../../returns/models/return.entity';

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn()
  created: Date;

  @UpdateDateColumn()
  updated: Date;

  @Column({ nullable: true, unique: true })
  order_number?: string;

  @ManyToOne(() => User, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  user?: User;

  @OneToMany(() => OrderItem, (item) => item.order, {
    cascade: true,
  })
  items: OrderItem[];

  @Column({
    type: 'enum',
    enum: OrderStatus,
    default: OrderStatus.Pending,
  })
  status: OrderStatus;

  /** Última mudança de estado (preenchida por trigger na BD, também para o Core) */
  @Column({ name: 'status_changed_at', type: 'timestamptz', nullable: true, insert: false, update: false })
  statusChangedAt?: Date | null;

  @Column({ name: 'cancellation_reason', type: 'varchar', length: 40, nullable: true })
  cancellationReason?: string | null;

  @Column({ name: 'cancellation_note', type: 'text', nullable: true })
  cancellationNote?: string | null;

  /** Quem da equipa assumiu a encomenda (validação com cliente e loja) */
  @Column({ name: 'claimed_by_id', type: 'int', nullable: true })
  claimedById?: number | null;

  @Column({ name: 'claimed_by_name', type: 'varchar', length: 120, nullable: true })
  claimedByName?: string | null;

  @Column({ name: 'claimed_at', type: 'timestamptz', nullable: true })
  claimedAt?: Date | null;

  @OneToOne(() => OrderDelivery, (delivery) => delivery.order, {
    cascade: true,
    onUpdate: 'CASCADE',
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn()
  delivery: OrderDelivery;

  @OneToOne(() => OrderPayment, (payment) => payment.order, {
    cascade: true,
    onUpdate: 'CASCADE',
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn()
  payment: OrderPayment;

  @Column()
  fullName: string;

  @Column()
  contactEmail: string;

  @Column()
  contactPhone: string;

  @Column({ nullable: true })
  message?: string;

  @Column({ type: 'varchar', length: 50, default: 'unknown' })
  source: string;

  @Column({ type: 'json', nullable: true })
  source_details?: any;

  @OneToOne(() => Return, (r) => r.order, {
    nullable: true,
  })
  return?: Return;
}
