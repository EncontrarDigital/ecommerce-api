-- Migration: Comunicação (fase 1) — campanhas por push, email e caixa de notificações
-- Date: 2026-12-19
-- Idempotente: pode correr mais de uma vez. Só acrescenta tabelas novas (não mexe em users).

BEGIN;

-- Campanhas (promoção, produto, institucional ou mensagem direta)
CREATE TABLE IF NOT EXISTS campaigns (
    id                  SERIAL PRIMARY KEY,
    created             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated             TIMESTAMPTZ NOT NULL DEFAULT now(),
    name                VARCHAR(160) NOT NULL,
    kind                VARCHAR(20) NOT NULL DEFAULT 'promotion',
    -- push, inbox (caixa de notificações da app), email
    channels            TEXT[] NOT NULL DEFAULT '{}',
    -- Público: { type: customers | shops | users | contacts, userIds?, tags? }
    audience            JSONB NOT NULL DEFAULT '{"type":"customers"}',
    "pushTitle"         VARCHAR(120),
    "pushBody"          VARCHAR(400),
    "pushImageUrl"      VARCHAR(1000),
    -- Destino ao tocar: { type: none | product | promotion | category | url, id?, url? }
    link                JSONB NOT NULL DEFAULT '{"type":"none"}',
    "emailSubject"      VARCHAR(300),
    "emailPreheader"    VARCHAR(300),
    "emailHtml"         TEXT,
    status              VARCHAR(20) NOT NULL DEFAULT 'draft',
    "scheduledAt"       TIMESTAMPTZ,
    "startedAt"         TIMESTAMPTZ,
    "finishedAt"        TIMESTAMPTZ,
    -- Público já transformado em entregas (permite retomar depois de uma falha)
    "enqueuedAt"        TIMESTAMPTZ,
    -- Só uma réplica da API trata a campanha de cada vez
    "lockedUntil"       TIMESTAMPTZ,
    "createdByUserId"   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    "sentByUserId"      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    error               TEXT,
    CONSTRAINT chk_campaigns_status CHECK (status IN
        ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
    CONSTRAINT chk_campaigns_kind CHECK (kind IN
        ('promotion', 'product', 'institutional', 'direct'))
);

CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns (status, "scheduledAt");

-- Uma linha por pessoa e canal
CREATE TABLE IF NOT EXISTS campaign_deliveries (
    id                  BIGSERIAL PRIMARY KEY,
    created             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated             TIMESTAMPTZ NOT NULL DEFAULT now(),
    "campaignId"        INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    channel             VARCHAR(10) NOT NULL,
    -- u:<id> (utilizador) ou c:<id> (contacto externo)
    "recipientKey"      VARCHAR(40) NOT NULL,
    "userId"            INTEGER REFERENCES users(id) ON DELETE SET NULL,
    "contactId"         INTEGER REFERENCES marketing_contacts(id) ON DELETE SET NULL,
    email               VARCHAR(254),
    status              VARCHAR(20) NOT NULL DEFAULT 'queued',
    "providerId"        VARCHAR(64),
    error               TEXT,
    "sentAt"            TIMESTAMPTZ,
    "openedAt"          TIMESTAMPTZ,
    "clickedAt"         TIMESTAMPTZ,
    CONSTRAINT uq_campaign_delivery UNIQUE ("campaignId", channel, "recipientKey"),
    CONSTRAINT chk_campaign_deliveries_status CHECK (status IN
        ('queued', 'processing', 'sent', 'delivered', 'opened', 'clicked',
         'bounced', 'complained', 'failed', 'skipped', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_queue ON campaign_deliveries ("campaignId", channel, status);
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_provider ON campaign_deliveries ("providerId") WHERE "providerId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_user ON campaign_deliveries ("userId");

-- Preferências de marketing dos utilizadores. Sem linha = recebe (clientes incluídos por defeito, com saída fácil)
CREATE TABLE IF NOT EXISTS marketing_preferences (
    "userId"            INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    updated             TIMESTAMPTZ NOT NULL DEFAULT now(),
    email               BOOLEAN NOT NULL DEFAULT true,
    push                BOOLEAN NOT NULL DEFAULT true,
    -- unsubscribe, bounce, complaint, app, admin
    "emailSource"       VARCHAR(20)
);

COMMIT;
