import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum EmailStatus {
  Sending = 'sending',
  Sent = 'sent',
  Delivered = 'delivered',
  Delayed = 'delayed',
  Opened = 'opened',
  Clicked = 'clicked',
  Bounced = 'bounced',
  Complained = 'complained',
  Failed = 'failed',
}

export interface EmailAttachmentMeta {
  filename: string;
  contentType?: string;
  size: number;
}

/** Email avulso enviado pelo admin, com o estado que o Resend devolve */
@Entity('communication_emails')
export class CommunicationEmail {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Column({ type: 'int', nullable: true })
  senderIdentityId?: number | null;

  @Column({ type: 'int', nullable: true })
  sentByUserId?: number | null;

  @Column({ type: 'varchar', length: 400 })
  fromAddress: string;

  @Column({ type: 'varchar', length: 254, nullable: true })
  replyTo?: string | null;

  @Column({ type: 'text', array: true })
  to: string[];

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  cc: string[];

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  bcc: string[];

  @Column({ type: 'varchar', length: 400 })
  subject: string;

  @Column({ type: 'text' })
  html: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  attachments: EmailAttachmentMeta[];

  @Column({ type: 'varchar', length: 64, nullable: true, unique: true })
  providerId?: string | null;

  @Column({ type: 'varchar', length: 20, default: EmailStatus.Sending })
  status: EmailStatus;

  @Column({ type: 'timestamptz', nullable: true })
  statusAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  openedAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  clickedAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  error?: string | null;
}
