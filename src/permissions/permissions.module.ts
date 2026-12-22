import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { PermissionsController } from './permissions.controller';
import { PermissionsService } from './permissions.service';

/** Perfis e permissões editáveis no admin. Global para o RolesGuard (APP_GUARD) o poder usar. */
@Global()
@Module({
  imports: [DiscoveryModule],
  controllers: [PermissionsController],
  providers: [PermissionsService],
  exports: [PermissionsService],
})
export class PermissionsModule {}
