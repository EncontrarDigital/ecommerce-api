-- Categoria ativa/desativada e se esconde os produtos que só existem nela (feature/categorias-ativas)
ALTER TABLE categories ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS hide_products boolean NOT NULL DEFAULT true;
