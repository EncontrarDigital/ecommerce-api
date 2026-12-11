import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { AudienceController } from './audience.controller';
import { AudienceService } from './audience.service';
import { RedisModule } from '../redis/redis.module';

@Module({
  imports: [RedisModule],
  controllers: [AudienceController, AnalyticsController],
  providers: [AnalyticsService, AudienceService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
