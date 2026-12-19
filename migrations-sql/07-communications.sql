-- Migration: Comunicação (fase 1) — remetentes, email avulso, contactos externos
-- Date: 2026-12-19
-- Idempotente: pode correr mais de uma vez. Só acrescenta tabelas novas.

BEGIN;

-- Endereços de onde a equipa pode enviar (domínio verificado no Resend) e quem os pode usar
CREATE TABLE IF NOT EXISTS sender_identities (
    id                  SERIAL PRIMARY KEY,
    created             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated             TIMESTAMPTZ NOT NULL DEFAULT now(),
    email               VARCHAR(254) NOT NULL UNIQUE,
    "displayName"       VARCHAR(120) NOT NULL,
    "replyTo"           VARCHAR(254),
    "signatureHtml"     TEXT,
    -- Utilizadores (ids) autorizados a enviar com este endereço
    "allowedUserIds"    INTEGER[] NOT NULL DEFAULT '{}',
    active              BOOLEAN NOT NULL DEFAULT true
);

-- Pessoas fora do ecossistema (investidores, imprensa, parceiros)
CREATE TABLE IF NOT EXISTS marketing_contacts (
    id                  SERIAL PRIMARY KEY,
    created             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated             TIMESTAMPTZ NOT NULL DEFAULT now(),
    email               VARCHAR(254) NOT NULL UNIQUE,
    name                VARCHAR(160),
    company             VARCHAR(160),
    tags                TEXT[] NOT NULL DEFAULT '{}',
    -- De onde veio o contacto: manual, import, ...
    source              VARCHAR(40) NOT NULL DEFAULT 'manual',
    notes               TEXT,
    "unsubscribedAt"    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_marketing_contacts_tags ON marketing_contacts USING GIN (tags);

-- Emails avulsos enviados pelo admin (histórico e estado vindo do Resend)
CREATE TABLE IF NOT EXISTS communication_emails (
    id                  SERIAL PRIMARY KEY,
    created             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated             TIMESTAMPTZ NOT NULL DEFAULT now(),
    "senderIdentityId"  INTEGER REFERENCES sender_identities(id) ON DELETE SET NULL,
    "sentByUserId"      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    "fromAddress"       VARCHAR(400) NOT NULL,
    "replyTo"           VARCHAR(254),
    "to"                TEXT[] NOT NULL,
    cc                  TEXT[] NOT NULL DEFAULT '{}',
    bcc                 TEXT[] NOT NULL DEFAULT '{}',
    subject             VARCHAR(400) NOT NULL,
    html                TEXT NOT NULL,
    -- Só metadados dos anexos (nome, tipo, tamanho); o conteúdo não fica guardado
    attachments         JSONB NOT NULL DEFAULT '[]',
    "providerId"        VARCHAR(64) UNIQUE,
    status              VARCHAR(20) NOT NULL DEFAULT 'sending',
    "statusAt"          TIMESTAMPTZ,
    "openedAt"          TIMESTAMPTZ,
    "clickedAt"         TIMESTAMPTZ,
    error               TEXT,
    CONSTRAINT chk_communication_emails_status CHECK (status IN
        ('sending', 'sent', 'delivered', 'delayed', 'opened', 'clicked', 'bounced', 'complained', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_communication_emails_created ON communication_emails(created);
CREATE INDEX IF NOT EXISTS idx_communication_emails_to ON communication_emails USING GIN ("to");

COMMIT;
