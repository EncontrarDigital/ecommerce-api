import { Global, Module } from '@nestjs/common';
import { SuperAdminService } from './super-admin.service';

@Global()
@Module({
  providers: [SuperAdminService],
  exports: [SuperAdminService],
})
export class SuperAdminModule {}
