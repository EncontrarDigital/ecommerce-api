-- Perfis e permissões geridos no admin (feature/perfis-permissoes)
-- Os 6 perfis atuais ficam como perfis de base; perfis novos assentam num deles (base_role).
CREATE TABLE IF NOT EXISTS profiles (
  id serial PRIMARY KEY,
  key varchar(60) NOT NULL UNIQUE,
  name varchar(120) NOT NULL,
  base_role varchar(20) NOT NULL,
  builtin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO profiles (key, name, base_role, builtin) VALUES
  ('admin', 'Administrador', 'admin', true),
  ('manager', 'Gestor', 'manager', true),
  ('sales', 'Lojista', 'sales', true),
  ('shoper', 'Estafeta', 'shoper', true),
  ('customer', 'Cliente', 'customer', true),
  ('disabled', 'Desativado', 'disabled', true)
ON CONFLICT (key) DO NOTHING;

-- Catálogo das permissões (uma por rota protegida). default_roles = perfis que a rota aceitava no código.
CREATE TABLE IF NOT EXISTS permissions_catalog (
  key varchar(160) PRIMARY KEY,
  area varchar(80) NOT NULL,
  label varchar(200) NOT NULL,
  default_roles varchar(120) NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profile_permissions (
  profile_id int NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  permission varchar(160) NOT NULL,
  PRIMARY KEY (profile_id, permission)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_id int NULL REFERENCES profiles(id) ON DELETE SET NULL;

-- Exceções por utilizador: allowed=true dá a permissão, allowed=false tira-a (por cima do perfil)
CREATE TABLE IF NOT EXISTS user_permission_overrides (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission varchar(160) NOT NULL,
  allowed boolean NOT NULL,
  PRIMARY KEY (user_id, permission)
);
