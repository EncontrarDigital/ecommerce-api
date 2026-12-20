import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CampaignRecurrence } from '../recurrence';

export enum CampaignStatus {
  Draft = 'draft',
  Scheduled = 'scheduled',
  /** Repete-se: cada execução cria uma campanha filha */
  Recurring = 'recurring',
  Sending = 'sending',
  Sent = 'sent',
  Cancelled = 'cancelled',
  Failed = 'failed',
}

export enum CampaignKind {
  Promotion = 'promotion',
  Product = 'product',
  Institutional = 'institutional',
  Direct = 'direct',
}

export enum CampaignChannel {
  Push = 'push',
  Inbox = 'inbox',
  Email = 'email',
}

export type AudienceType = 'customers' | 'shops' | 'users' | 'contacts';

export interface CampaignAudience {
  type: AudienceType;
  /** Para "users": utilizadores escolhidos à mão */
  userIds?: number[];
  /** Para "contacts": só contactos com alguma destas etiquetas (vazio = todos) */
  tags?: string[];
}

export type LinkType = 'none' | 'product' | 'promotion' | 'category' | 'url';

export interface CampaignLink {
  type: LinkType;
  id?: number;
  url?: string;
}

/** Campanha de marketing ou mensagem direta, por push, caixa de notificações e email */
@Entity('campaigns')
export class Campaign {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ type: 'varchar', length: 20, default: CampaignKind.Promotion })
  kind: CampaignKind;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  channels: CampaignChannel[];

  @Column({ type: 'jsonb', default: () => `'{"type":"customers"}'` })
  audience: CampaignAudience;

  @Column({ type: 'varchar', length: 120, nullable: true })
  pushTitle?: string | null;

  @Column({ type: 'varchar', length: 400, nullable: true })
  pushBody?: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  pushImageUrl?: string | null;

  @Column({ type: 'jsonb', default: () => `'{"type":"none"}'` })
  link: CampaignLink;

  @Column({ type: 'varchar', length: 300, nullable: true })
  emailSubject?: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  emailPreheader?: string | null;

  @Column({ type: 'text', nullable: true })
  emailHtml?: string | null;

  @Column({ type: 'varchar', length: 20, default: CampaignStatus.Draft })
  status: CampaignStatus;

  @Column({ type: 'timestamptz', nullable: true })
  scheduledAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  enqueuedAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  lockedUntil?: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  recurrence?: CampaignRecurrence | null;

  @Column({ type: 'timestamptz', nullable: true })
  nextRunAt?: Date | null;

  /** Campanha que se repete e que deu origem a esta execução */
  @Column({ type: 'int', nullable: true })
  parentId?: number | null;

  @Column({ type: 'int', nullable: true })
  createdByUserId?: number | null;

  @Column({ type: 'int', nullable: true })
  sentByUserId?: number | null;

  @Column({ type: 'text', nullable: true })
  error?: string | null;
}
