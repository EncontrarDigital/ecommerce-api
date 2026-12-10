import { Column, Entity, PrimaryColumn } from 'typeorm';

const num = { type: 'numeric', nullable: true, transformer: { to: (v: any) => v, from: (v: any) => (v == null ? null : Number(v)) } } as const;

/** Métricas diárias por loja. Colunas a null = a loja não fornece esse valor. */
@Entity('app_store_daily')
export class AppStoreDaily {
  @PrimaryColumn({ length: 10 })
  platform: 'android' | 'ios';

  @PrimaryColumn({ type: 'date' })
  date: string;

  @Column({ type: 'int', nullable: true })
  installs: number | null;

  @Column({ type: 'int', nullable: true })
  uninstalls: number | null;

  @Column({ type: 'int', nullable: true })
  updates: number | null;

  @Column({ name: 'active_devices', type: 'int', nullable: true })
  activeDevices: number | null;

  @Column({ name: 'crash_rate', ...num })
  crashRate: number | null;

  @Column({ name: 'anr_rate', ...num })
  anrRate: number | null;

  /** Nota média acumulada na loja (só Android, vinda dos relatórios). */
  @Column({ name: 'avg_rating', ...num })
  avgRating: number | null;
}
