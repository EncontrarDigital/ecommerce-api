import { Injectable, Logger } from '@nestjs/common';
import { OperationLogsService } from '../operation-logs/operation-logs.service';
import { UsersService } from '../users/users.service';

export type LoginOutcome = 'success' | 'failed' | 'locked' | 'blocked' | 'expired' | 'unlocked' | 'account_blocked';

const ACTIONS: Record<LoginOutcome, string> = {
  success: 'log in',
  failed: 'login failed',
  locked: 'login locked',
  blocked: 'login blocked',
  expired: 'session expired',
  unlocked: 'login unlocked',
  account_blocked: 'login account blocked',
};

/** Registo de logins no Registo de operações: resultado, IP e dispositivo */
@Injectable()
export class LoginAuditService {
  private readonly logger = new Logger(LoginAuditService.name);

  constructor(private readonly logs: OperationLogsService, private readonly users: UsersService) {}

  async record(
    request: any,
    params: { email?: string; outcome: LoginOutcome; userId?: number; area?: 'admin' | 'store' },
  ): Promise<void> {
    try {
      let userId = params.userId;
      if (!userId && params.email) {
        const user = await this.users.findUserToLogin(params.email).catch(() => null);
        userId = user?.id;
      }
      await this.logs.logOperation({
        userId: userId ?? 0,
        action: ACTIONS[params.outcome],
        entity: 'auth',
        details: {
          email: params.email,
          area: params.area ?? (request?.isAdmin ? 'admin' : 'store'),
          ip: request?.ip,
          userAgent: String(request?.headers?.['user-agent'] || '').slice(0, 300),
        },
      });
    } catch (error) {
      this.logger.warn(`Registo de login falhou: ${(error as Error).message}`);
    }
  }
}
