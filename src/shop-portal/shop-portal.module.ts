import { Module } from '@nestjs/common';
import { ShopPortalController } from './shop-portal.controller';
import { ShopPortalService } from './shop-portal.service';

@Module({
  controllers: [ShopPortalController],
  providers: [ShopPortalService],
})
export class ShopPortalModule {}
