-- Migration: resolução de alertas de pagamentos online no Admin
-- Date: 2026-12-06
-- Idempotente.

BEGIN;

ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMPTZ;
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS "resolvedBy" VARCHAR(120);
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS "resolutionNote" TEXT;

COMMIT;

SELECT column_name FROM information_schema.columns
WHERE table_name = 'payment_transactions' AND column_name IN ('resolvedAt', 'resolvedBy', 'resolutionNote');
