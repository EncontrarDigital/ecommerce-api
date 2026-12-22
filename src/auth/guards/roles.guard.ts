import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../users/models/role.enum';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { PermissionsService } from '../../permissions/permissions.service';
import { isSuperAdmin } from '../../super-admin/super-admin';

/**
 * Rotas com @Roles(...): a decisão vem dos perfis e permissões editáveis no admin (PermissionsService).
 * PERMISSIONS_MODE=shadow (por omissão): decide como antes (pelo perfil) e só regista as diferenças com o
 * sistema novo. PERMISSIONS_MODE=enforce: decide pelas permissões. O super admin pode sempre tudo.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() private readonly permissions?: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles) {
      return true;
    }
    const user = context.switchToHttp().getRequest().user;
    if (!user) {
      throw new UnauthorizedException(['unauthorized']);
    }
    const old = requiredRoles.includes(user.role);
    let allowed = old;
    if (this.permissions && !isSuperAdmin(user)) {
      const key = PermissionsService.keyFor(context.getClass(), context.getHandler());
      try {
        // bloqueio "só super admin" (funcionalidade não libertada): vale sempre, também em modo sombra
        if (await this.permissions.isLocked(key)) throw new NotFoundException(['not found']);
        const neu = await this.permissions.has(user, key);
        if (this.permissions.mode === 'enforce') allowed = neu;
        else if (neu !== old) this.permissions.recordDivergence(String(user.role), key, old, neu);
      } catch (e) {
        if (e instanceof NotFoundException) throw e;
        // tabelas em falta ou BD lenta: fica a decisão antiga
      }
    }
    if (allowed) {
      return true;
    }
    throw new ForbiddenException(['forbidden']);
  }
}
