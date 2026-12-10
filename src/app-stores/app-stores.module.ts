import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RedisModule } from '../redis/redis.module';
import { AppStoresController } from './app-stores.controller';
import { AppStoresService } from './app-stores.service';
import { AppStoreStatus } from './models/app-store-status.entity';
import { AppStoreDaily } from './models/app-store-daily.entity';
import { AppStoreBreakdown } from './models/app-store-breakdown.entity';
import { AppStoreReview } from './models/app-store-review.entity';

@Module({
  imports: [TypeOrmModule.forFeature([AppStoreStatus, AppStoreDaily, AppStoreBreakdown, AppStoreReview]), RedisModule],
  controllers: [AppStoresController],
  providers: [AppStoresService],
})
export class AppStoresModule {}
