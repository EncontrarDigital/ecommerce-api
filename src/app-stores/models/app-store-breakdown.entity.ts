import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Valores diários por país ou versão da app. */
@Entity('app_store_breakdown')
export class AppStoreBreakdown {
  @PrimaryColumn({ length: 10 })
  platform: 'android' | 'ios';

  @PrimaryColumn({ type: 'date' })
  date: string;

  /** 'country_installs' | 'version_devices' */
  @PrimaryColumn({ length: 30 })
  dimension: string;

  @PrimaryColumn({ length: 80 })
  label: string;

  @Column({ type: 'int', default: 0 })
  value: number;
}
