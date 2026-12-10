import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Aprovação de produtos. Os produtos que já existem ficam 'approved' (nada desaparece);
 * os criados por lojistas a partir daqui entram como 'pending' (definido pelo Nest e pelo Core).
 */
export class AddProductApproval1781100000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS approval_status varchar(10) NOT NULL DEFAULT 'approved',
        ADD COLUMN IF NOT EXISTS rejection_reason text NULL,
        ADD COLUMN IF NOT EXISTS approved_by_id int NULL,
        ADD COLUMN IF NOT EXISTS approved_at timestamptz NULL;
      CREATE INDEX IF NOT EXISTS idx_products_approval_pending ON products (approval_status) WHERE approval_status <> 'approved';
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP INDEX IF EXISTS idx_products_approval_pending;
      ALTER TABLE products
        DROP COLUMN IF EXISTS approved_at,
        DROP COLUMN IF EXISTS approved_by_id,
        DROP COLUMN IF EXISTS rejection_reason,
        DROP COLUMN IF EXISTS approval_status;
    `);
  }
}
