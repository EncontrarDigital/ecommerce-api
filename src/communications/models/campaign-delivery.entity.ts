import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CampaignChannel } from './campaign.entity';

export enum DeliveryStatus {
  Queued = 'queued',
  Processing = 'processing',
  Sent = 'sent',
  Delivered = 'delivered',
  Opened = 'opened',
  Clicked = 'clicked',
  Bounced = 'bounced',
  Complained = 'complained',
  Failed = 'failed',
  Skipped = 'skipped',
  Cancelled = 'cancelled',
}

/** Uma entrega por pessoa e canal */
@Entity('campaign_deliveries')
export class CampaignDelivery {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated: Date;

  @Column({ type: 'int' })
  campaignId: number;

  @Column({ type: 'varchar', length: 10 })
  channel: CampaignChannel;

  @Column({ type: 'varchar', length: 40 })
  recipientKey: string;

  @Column({ type: 'int', nullable: true })
  userId?: number | null;

  @Column({ type: 'int', nullable: true })
  contactId?: number | null;

  @Column({ type: 'varchar', length: 254, nullable: true })
  email?: string | null;

  @Column({ type: 'varchar', length: 20, default: DeliveryStatus.Queued })
  status: DeliveryStatus;

  @Column({ type: 'varchar', length: 64, nullable: true })
  providerId?: string | null;

  @Column({ type: 'text', nullable: true })
  error?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  sentAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  openedAt?: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  clickedAt?: Date | null;
}
