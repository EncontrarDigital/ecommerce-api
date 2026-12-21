import { Role } from '../users/models/role.enum';

/**
 * Super admin: uma conta "admin" reconhecida pelo email (variável SUPER_ADMIN_EMAILS, separada por vírgulas).
 * Tem tudo o que o admin tem e ainda o centro de controlo e a comunicação. Os outros admins e managers
 * não a veem: fica fora das listas, do registo de operações, dos relatórios e da presença online.
 */
export const DEFAULT_SUPER_ADMIN_EMAILS = 'thecarrentals.26@gmail.com';

export function superAdminEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.SUPER_ADMIN_EMAILS ?? DEFAULT_SUPER_ADMIN_EMAILS)
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isSuperAdminEmail(email?: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  return !!email && superAdminEmails(env).includes(email.trim().toLowerCase());
}

export function isSuperAdmin(user?: { email?: string | null; role?: string | null } | null, env: NodeJS.ProcessEnv = process.env): boolean {
  return !!user && user.role === Role.Admin && isSuperAdminEmail(user.email, env);
}

/** Nome que aparece aos outros quando o super admin age (assumir encomenda, resolver pagamento, levantamento) */
export const GHOST_ACTOR_NAME = 'Sistema';

/** Nome do autor visível aos outros: o super admin aparece como "Sistema". */
export function visibleActorName(
  user: { email?: string | null; firstName?: string | null; lastName?: string | null } | null | undefined,
  fallback: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (user && isSuperAdminEmail(user.email, env)) return GHOST_ACTOR_NAME;
  return fallback;
}
