-- Migration: bloqueio de contas pelo admin
-- Date: 2026-12-21
-- Idempotente. Só acrescenta colunas à tabela users (partilhada pela API Nest e pelo Core).

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_reason VARCHAR(500);
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_by INTEGER;

CREATE INDEX IF NOT EXISTS idx_users_blocked ON users (is_blocked) WHERE is_blocked = true;

COMMIT;
