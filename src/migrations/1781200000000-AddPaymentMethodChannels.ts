import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ligar/desligar métodos de pagamento por canal a partir do admin.
 * Todos ficam ligados (nada muda para o cliente), exceto a WiPay nas apps, que ainda não a suportam.
 */
export class AddPaymentMethodChannels1781200000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE payment_methods
        ADD COLUMN IF NOT EXISTS enabled_web boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS enabled_app boolean NOT NULL DEFAULT true;
      UPDATE payment_methods SET enabled_app = false WHERE LOWER(name) = 'wipay';
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE payment_methods
        DROP COLUMN IF EXISTS enabled_app,
        DROP COLUMN IF EXISTS enabled_web;
    `);
  }
}
