-- Migration: levantamentos WiPay (cashouts) — para o IBAN da empresa ou reembolsos a clientes
-- Date: 2026-12-08
-- Idempotente: pode correr mais de uma vez.

BEGIN;

CREATE TABLE IF NOT EXISTS wipay_cashouts (
    id                       SERIAL PRIMARY KEY,
    created                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- withdrawal: para o IBAN da empresa; refund: reembolso de um pagamento online a um cliente
    kind                     VARCHAR(12) NOT NULL,
    "referenceId"            VARCHAR(64) NOT NULL UNIQUE,
    "providerCashoutId"      VARCHAR(64) UNIQUE,
    "orderId"                INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    "paymentTransactionId"   INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL,
    amount                   NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    iban                     VARCHAR(34) NOT NULL,
    "beneficiaryName"        VARCHAR(120),
    status                   VARCHAR(12) NOT NULL DEFAULT 'requested',
    "statusReason"           VARCHAR(10),
    "statusAt"               TIMESTAMPTZ,
    "requestError"           TEXT,
    "callbackPayload"        JSONB,
    "callbackCount"          INTEGER NOT NULL DEFAULT 0,
    "requestedBy"            VARCHAR(120),
    note                     TEXT,
    CONSTRAINT chk_wipay_cashouts_kind CHECK (kind IN ('withdrawal', 'refund')),
    CONSTRAINT chk_wipay_cashouts_status
        CHECK (status IN ('requested', 'accepted', 'rejected', 'failed', 'error', 'unknown')),
    CONSTRAINT chk_wipay_cashouts_refund
        CHECK (kind <> 'refund' OR "paymentTransactionId" IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_wipay_cashouts_created ON wipay_cashouts(created);
CREATE INDEX IF NOT EXISTS idx_wipay_cashouts_order ON wipay_cashouts("orderId");
CREATE INDEX IF NOT EXISTS idx_wipay_cashouts_payment ON wipay_cashouts("paymentTransactionId");

COMMIT;

-- Verificação
\d wipay_cashouts
