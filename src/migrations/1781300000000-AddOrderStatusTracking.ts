import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gestão das encomendas pendentes:
 * - status_changed_at: hora da última mudança de estado (trigger: vale para o Nest e para o Core)
 * - cancellation_reason / cancellation_note: motivo do cancelamento
 */
export class AddOrderStatusTracking1781300000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS status_changed_at timestamptz NULL,
        ADD COLUMN IF NOT EXISTS cancellation_reason varchar(40) NULL,
        ADD COLUMN IF NOT EXISTS cancellation_note text NULL;
      UPDATE orders SET status_changed_at = COALESCE(updated, created) WHERE status_changed_at IS NULL;

      CREATE OR REPLACE FUNCTION orders_status_changed_at() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
          NEW.status_changed_at := now();
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_orders_status_changed_at ON orders;
      CREATE TRIGGER trg_orders_status_changed_at
        BEFORE INSERT OR UPDATE OF status ON orders
        FOR EACH ROW EXECUTE FUNCTION orders_status_changed_at();

      CREATE INDEX IF NOT EXISTS idx_orders_status_changed ON orders (status, status_changed_at);
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP TRIGGER IF EXISTS trg_orders_status_changed_at ON orders;
      DROP FUNCTION IF EXISTS orders_status_changed_at();
      DROP INDEX IF EXISTS idx_orders_status_changed;
      ALTER TABLE orders
        DROP COLUMN IF EXISTS cancellation_note,
        DROP COLUMN IF EXISTS cancellation_reason,
        DROP COLUMN IF EXISTS status_changed_at;
    `);
  }
}
