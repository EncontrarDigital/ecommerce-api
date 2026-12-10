import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tabelas da sincronização com a Google Play e a App Store (só criação; não mexe em dados existentes). */
export class CreateAppStoreTables1781000000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS app_store_status (
        platform varchar(10) PRIMARY KEY,
        last_sync_at timestamptz NULL,
        last_error text NULL,
        live_version varchar(40) NULL,
        release_state varchar(80) NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS app_store_daily (
        platform varchar(10) NOT NULL,
        date date NOT NULL,
        installs int NULL,
        uninstalls int NULL,
        updates int NULL,
        active_devices int NULL,
        crash_rate numeric NULL,
        anr_rate numeric NULL,
        avg_rating numeric NULL,
        PRIMARY KEY (platform, date)
      );
      CREATE TABLE IF NOT EXISTS app_store_breakdown (
        platform varchar(10) NOT NULL,
        date date NOT NULL,
        dimension varchar(30) NOT NULL,
        label varchar(80) NOT NULL,
        value int NOT NULL DEFAULT 0,
        PRIMARY KEY (platform, date, dimension, label)
      );
      CREATE TABLE IF NOT EXISTS app_store_reviews (
        platform varchar(10) NOT NULL,
        external_id varchar(120) NOT NULL,
        author varchar(120) NOT NULL DEFAULT '',
        rating smallint NOT NULL,
        title varchar(300) NULL,
        text text NOT NULL DEFAULT '',
        reviewed_at timestamptz NOT NULL,
        app_version varchar(40) NULL,
        country varchar(10) NULL,
        device varchar(120) NULL,
        reply_text text NULL,
        reply_at timestamptz NULL,
        PRIMARY KEY (platform, external_id)
      );
      CREATE INDEX IF NOT EXISTS idx_app_store_reviews_platform_date ON app_store_reviews (platform, reviewed_at);
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP TABLE IF EXISTS app_store_reviews;
      DROP TABLE IF EXISTS app_store_breakdown;
      DROP TABLE IF EXISTS app_store_daily;
      DROP TABLE IF EXISTS app_store_status;
    `);
  }
}
