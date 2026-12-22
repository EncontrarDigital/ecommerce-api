import { CanActivate, ExecutionContext, Injectable, NotFoundException, Optional, UseGuards, applyDecorators } from '@nestjs/common';
import { isSuperAdmin } from './super-admin';
import { PermissionsService } from '../permissions/permissions.service';

/** Só o super admin. Para os outros a rota responde 404, como se não existisse. */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(@Optional() private readonly permissions?: PermissionsService) {}

  /** O super admin pode, no ecrã de permissões, abrir uma destas rotas à equipa (deixa de estar bloqueada) */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user;
    if (isSuperAdmin(user)) return true;
    if (this.permissions) {
      const key = PermissionsService.keyFor(context.getClass(), context.getHandler());
      const unlocked = await this.permissions.isLocked(key).then((l) => !l).catch(() => false);
      if (unlocked) return true; // a grelha (RolesGuard) decide quem pode
    }
    throw new NotFoundException(['not found']);
  }
}

export const SuperAdminOnly = () => applyDecorators(UseGuards(SuperAdminGuard));
