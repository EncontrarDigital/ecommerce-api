import { Injectable, Logger } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notification.service';
import { NotificationType } from '../notifications/models/notification.entity';
import { MailService } from '../mail/mail.service';
import { Role } from '../users/models/role.enum';
import { LoginThrottleService } from './login-throttle.service';

/**
 * Quando um email fica bloqueado por tentativas falhadas:
 * - sem conta: aviso no sino à equipa (muitas vezes é uma loja que se registou com outro email);
 * - com conta: email ao dono a dizer que a conta esteve bloqueada.
 * No máximo um aviso por email a cada 6 h.
 */
@Injectable()
export class LoginAlertService {
  private readonly logger = new Logger(LoginAlertService.name);

  constructor(
    private readonly users: UsersService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly throttle: LoginThrottleService,
  ) {}

  async onLocked(email: string, area: 'admin' | 'store'): Promise<void> {
    try {
      if (!email || !(await this.throttle.firstAlert(email))) return;
      const user = await this.users.findUserToLogin(email).catch(() => null);
      const where = area === 'admin' ? 'no painel' : 'no website/app';

      if (!user) {
        for (const role of [Role.Admin, Role.Manager]) {
          await this.notifications
            .notifyUsersByRole({
              role,
              title: 'Login bloqueado: email sem conta',
              message: `${email} falhou 5 vezes ${where} e ficou bloqueado 15 min. Não existe conta com este email: pode ser uma loja que se registou com outro email. Vale a pena contactar.`,
              type: NotificationType.SYSTEM,
              actionUrl: '/operations',
            } as any)
            .catch(() => undefined);
        }
        return;
      }

      const name = (user.firstName || '').trim();
      await this.mail.sendMailWithAttachment({
        to: user.email,
        subject: 'Encontrar: a sua conta foi bloqueada temporariamente',
        text:
          `Olá${name ? ' ' + name : ''},\n\n` +
          `Houve 5 tentativas de entrada falhadas na sua conta Encontrar (${user.email}). ` +
          `Por segurança, a entrada ficou bloqueada durante 15 minutos.\n\n` +
          `Se foi você, aguarde 15 minutos e tente de novo com a palavra-passe correta. ` +
          `Se não se lembra dela, fale connosco pelo WhatsApp +244 935 016 838.\n\n` +
          `Se não foi você, não precisa de fazer nada: a sua palavra-passe não foi alterada. ` +
          `Mesmo assim, recomendamos que a mude.\n\nEquipa Encontrar\n`,
        attachments: [],
      });
    } catch (error) {
      this.logger.warn(`Aviso de bloqueio falhou: ${(error as Error).message}`);
    }
  }
}
