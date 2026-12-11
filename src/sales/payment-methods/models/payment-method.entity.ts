import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('payment_methods')
export class PaymentMethod {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column()
  description: string;

  @Column({ type: 'double precision' })
  price: number;

  /** Disponível no website (encomendas pelo Nest) */
  @Column({ name: 'enabled_web', type: 'boolean', default: true })
  enabledWeb: boolean;

  /** Disponível nas apps (encomendas pelo Core) */
  @Column({ name: 'enabled_app', type: 'boolean', default: true })
  enabledApp: boolean;
}
