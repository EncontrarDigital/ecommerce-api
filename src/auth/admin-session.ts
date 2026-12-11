import { LoginAuditService } from './login-audit.service';

/** Inatividade máxima da sessão do admin (renovada a cada pedido: rolling) */
export const ADMIN_IDLE_MS = Number(process.env.ADMIN_SESSION_IDLE_MINUTES || 30) * 60 * 1000;
/** Duração máxima da sessão do admin, mesmo com uso contínuo (obriga a novo login) */
export const ADMIN_MAX_AGE_MS = Number(process.env.ADMIN_SESSION_MAX_HOURS || 12) * 60 * 60 * 1000;

/**
 * Duração máxima das sessões do admin: passado o limite desde o login, a sessão é destruída
 * e o pedido recebe 401 (o admin volta ao login). Sessões anteriores a esta regra contam a partir de agora.
 */
export function adminSessionLimits(audit: LoginAuditService) {
  return (req: any, res: any, next: () => void) => {
    if (!req.isAdmin || !req.session || !req.isAuthenticated?.()) return next();
    const now = Date.now();
    if (!req.session.loginAt) req.session.loginAt = now;
    if (now - req.session.loginAt <= ADMIN_MAX_AGE_MS) return next();

    const userId = req.user?.id;
    void audit.record(req, { outcome: 'expired', userId, area: 'admin' });
    req.logout(() => {
      req.session.destroy(() => {
        res.status(401).json({ statusCode: 401, message: ['session expired'], reason: 'max-age' });
      });
    });
  };
}
