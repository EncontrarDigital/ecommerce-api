import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Endereço de onde a equipa envia (domínio verificado no Resend) e quem o pode usar */
@Entity('sender_identities')
export class SenderIdentity {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Column({ type: 'varchar', length: 254, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 120 })
  displayName: string;

  @Column({ type: 'varchar', length: 254, nullable: true })
  replyTo?: string | null;

  @Column({ type: 'text', nullable: true })
  signatureHtml?: string | null;

  /** Utilizadores autorizados a enviar com este endereço */
  @Column({ type: 'int', array: true, default: () => "'{}'" })
  allowedUserIds: number[];

  @Column({ default: true })
  active: boolean;
}
