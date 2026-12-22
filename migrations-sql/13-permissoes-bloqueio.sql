-- Permissões "só super admin" ligadas/desligadas no ecrã (sem deploy). NULL = segue o código (@SuperAdminOnly).
ALTER TABLE permissions_catalog ADD COLUMN IF NOT EXISTS super_admin_only boolean NULL;
-- Por agora o próprio ecrã "Perfis e permissões" fica só para o super admin
UPDATE permissions_catalog SET super_admin_only = true WHERE key LIKE 'Permissions.%' AND key <> 'Permissions.me';
