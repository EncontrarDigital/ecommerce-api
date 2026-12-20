import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Pessoa fora do ecossistema (investidor, imprensa, parceiro) */
@Entity('marketing_contacts')
export class MarketingContact {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Column({ type: 'varchar', length: 254, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 160, nullable: true })
  name?: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  company?: string | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  tags: string[];

  @Column({ type: 'varchar', length: 40, default: 'manual' })
  source: string;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  unsubscribedAt?: Date | null;
}
