import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Estado da ligação a cada loja (uma linha por plataforma). */
@Entity('app_store_status')
export class AppStoreStatus {
  @PrimaryColumn({ length: 10 })
  platform: 'android' | 'ios';

  @Column({ name: 'last_sync_at', type: 'timestamptz', nullable: true })
  lastSyncAt: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'live_version', length: 40, nullable: true })
  liveVersion: string | null;

  @Column({ name: 'release_state', length: 80, nullable: true })
  releaseState: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
