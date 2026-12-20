import { CanActivate, ExecutionContext, Injectable, NotFoundException, UseGuards, applyDecorators } from '@nestjs/common';
import { isSuperAdmin } from './super-admin';

/** Só o super admin. Para os outros a rota responde 404, como se não existisse. */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user;
    if (!isSuperAdmin(user)) throw new NotFoundException(['not found']);
    return true;
  }
}

export const SuperAdminOnly = () => applyDecorators(UseGuards(SuperAdminGuard));
