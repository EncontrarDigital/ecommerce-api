import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { LoginThrottleService } from '../login-throttle.service';
import { LoginAuditService } from '../login-audit.service';
import { LoginAlertService } from '../login-alert.service';
import { AccountBlockedException } from '../account-blocked.exception';

@Injectable()
export class LocalAuthGuard extends AuthGuard('local') {
  constructor(
    private readonly throttle: LoginThrottleService,
    private readonly audit: LoginAuditService,
    private readonly alerts: LoginAlertService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const email = String(request.body?.email || '').trim().toLowerCase();
    const ip = request.ip || '';

    try {
      await this.throttle.assertAllowed(email, ip);
    } catch (error) {
      await this.audit.record(request, { email, outcome: 'blocked' });
      throw error;
    }

    try {
      await super.canActivate(context);
    } catch (error) {
      if (error instanceof AccountBlockedException) {
        // password certa: não conta como tentativa falhada
        await this.audit.record(request, { email, outcome: 'account_blocked' });
      } else if (error instanceof UnauthorizedException) {
        const locked = await this.throttle.recordFailure(email, ip);
        await this.audit.record(request, { email, outcome: locked ? 'locked' : 'failed' });
        // sem await: o aviso (sino / email) não atrasa a resposta
        if (locked) void this.alerts.onLocked(email, request.isAdmin ? 'admin' : 'store');
      }
      throw error;
    }

    await super.logIn(request);
    await this.throttle.recordSuccess(email);
    await this.audit.record(request, { email, outcome: 'success', userId: request.user?.id });
    return true;
  }
}
