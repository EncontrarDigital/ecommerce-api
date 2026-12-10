import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('app_store_reviews')
@Index(['platform', 'reviewedAt'])
export class AppStoreReview {
  @PrimaryColumn({ length: 10 })
  platform: 'android' | 'ios';

  @PrimaryColumn({ name: 'external_id', length: 120 })
  externalId: string;

  @Column({ length: 120, default: '' })
  author: string;

  @Column({ type: 'smallint' })
  rating: number;

  @Column({ length: 300, nullable: true })
  title: string | null;

  @Column({ type: 'text', default: '' })
  text: string;

  @Column({ name: 'reviewed_at', type: 'timestamptz' })
  reviewedAt: Date;

  @Column({ name: 'app_version', length: 40, nullable: true })
  appVersion: string | null;

  @Column({ length: 10, nullable: true })
  country: string | null;

  @Column({ length: 120, nullable: true })
  device: string | null;

  @Column({ name: 'reply_text', type: 'text', nullable: true })
  replyText: string | null;

  @Column({ name: 'reply_at', type: 'timestamptz', nullable: true })
  replyAt: Date | null;
}
