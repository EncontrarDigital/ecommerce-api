-- Migration: Comunicação — campanhas que se repetem (diário, semanal, mensal)
-- Date: 2026-12-19
-- Idempotente. Só acrescenta colunas e alarga a lista de estados.

BEGIN;

-- { freq: daily | weekly | monthly, time: "HH:mm" (hora de Luanda), weekday?: 0-6, monthday?: 1-28, until?: "YYYY-MM-DD" }
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS recurrence JSONB;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS "nextRunAt" TIMESTAMPTZ;
-- Cada repetição é uma campanha filha (com os seus resultados) da campanha que se repete
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS "parentId" INTEGER REFERENCES campaigns(id) ON DELETE SET NULL;

ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS chk_campaigns_status;
ALTER TABLE campaigns ADD CONSTRAINT chk_campaigns_status CHECK (status IN
    ('draft', 'scheduled', 'recurring', 'sending', 'sent', 'cancelled', 'failed'));

CREATE INDEX IF NOT EXISTS idx_campaigns_parent ON campaigns ("parentId");
CREATE INDEX IF NOT EXISTS idx_campaigns_next_run ON campaigns ("nextRunAt") WHERE status = 'recurring';

COMMIT;
