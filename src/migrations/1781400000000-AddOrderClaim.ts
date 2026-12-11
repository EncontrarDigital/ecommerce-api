import { MigrationInterface, QueryRunner } from 'typeorm';

/** "Assumir" uma encomenda: quem da equipa ficou com ela e quando (a encomenda continua pending) */
export class AddOrderClaim1781400000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS claimed_by_id int NULL,
        ADD COLUMN IF NOT EXISTS claimed_by_name varchar(120) NULL,
        ADD COLUMN IF NOT EXISTS claimed_at timestamptz NULL;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE orders
        DROP COLUMN IF EXISTS claimed_at,
        DROP COLUMN IF EXISTS claimed_by_name,
        DROP COLUMN IF EXISTS claimed_by_id;
    `);
  }
}
