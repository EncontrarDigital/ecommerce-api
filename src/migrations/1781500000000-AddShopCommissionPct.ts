import { MigrationInterface, QueryRunner } from 'typeorm';

/** Margem de lucro por loja; NULL = usa a margem global (setting "Comissão") */
export class AddShopCommissionPct1781500000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE shops ADD COLUMN IF NOT EXISTS commission_pct numeric(5,2) NULL;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE shops DROP COLUMN IF EXISTS commission_pct;`);
  }
}
