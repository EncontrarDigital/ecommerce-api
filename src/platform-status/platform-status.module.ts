import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { PlatformStatusController } from './platform-status.controller';
import { PlatformStatusService } from './platform-status.service';

@Module({
  imports: [SettingsModule],
  controllers: [PlatformStatusController],
  providers: [PlatformStatusService],
})
export class PlatformStatusModule {}
