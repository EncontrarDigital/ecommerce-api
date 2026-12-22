import { MigrationInterface, QueryRunner } from 'typeorm';

/** Categoria ativa/desativada e se esconde os produtos que só existem nela */
export class AddCategoryActive1781600000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE categories ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;`);
    await q.query(`ALTER TABLE categories ADD COLUMN IF NOT EXISTS hide_products boolean NOT NULL DEFAULT true;`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE categories DROP COLUMN IF EXISTS hide_products;`);
    await q.query(`ALTER TABLE categories DROP COLUMN IF EXISTS active;`);
  }
}
