-- Migration: pagamentos online WiPay (e-Kwanza / Multicaixa Express)
-- Date: 2026-12-06
-- Idempotente: pode correr mais de uma vez.

BEGIN;

CREATE TABLE IF NOT EXISTS payment_transactions (
    id                      SERIAL PRIMARY KEY,
    created                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    "orderId"               INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    provider                VARCHAR(20) NOT NULL DEFAULT 'wipay',
    type                    VARCHAR(10) NOT NULL DEFAULT 'payment',
    "referenceId"           VARCHAR(64) NOT NULL UNIQUE,
    "publicToken"           UUID NOT NULL UNIQUE,
    "providerTransactionId" VARCHAR(64) UNIQUE,
    "parentTransactionId"   INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL,
    status                  VARCHAR(20) NOT NULL DEFAULT 'created',
    "statusReason"          VARCHAR(10),
    processor               VARCHAR(30),
    amount                  NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    currency                VARCHAR(3) NOT NULL DEFAULT 'aoa',
    customer                VARCHAR(30),
    "checkoutUrl"           TEXT,
    "expiresAt"             TIMESTAMPTZ NOT NULL,
    "finalizedAt"           TIMESTAMPTZ,
    "requestError"          TEXT,
    "callbackPayload"       JSONB,
    "callbackCount"         INTEGER NOT NULL DEFAULT 0,
    "needsReview"           BOOLEAN NOT NULL DEFAULT false,
    "reviewReason"          VARCHAR(255),
    CONSTRAINT chk_payment_transactions_status
        CHECK (status IN ('created', 'pending', 'accepted', 'rejected', 'expired', 'error')),
    CONSTRAINT chk_payment_transactions_type CHECK (type IN ('payment', 'refund'))
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_order ON payment_transactions("orderId");
CREATE INDEX IF NOT EXISTS idx_payment_transactions_status ON payment_transactions(status);
-- Admin: lista de pagamentos que precisam de intervenção
CREATE INDEX IF NOT EXISTS idx_payment_transactions_review
    ON payment_transactions("needsReview") WHERE "needsReview";

-- Método de pagamento usado pelo website/app (nome = WIPAY_PAYMENT_METHOD_NAME)
INSERT INTO payment_methods (name, description, price)
SELECT 'wipay', 'Pagar online (e-Kwanza / Multicaixa Express)', 0
WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE LOWER(name) = 'wipay');

COMMIT;

-- Verificação
SELECT id, name, description FROM payment_methods WHERE LOWER(name) = 'wipay';
\d payment_transactions
