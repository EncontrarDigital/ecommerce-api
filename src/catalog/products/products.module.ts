import { forwardRef, Module } from '@nestjs/common';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Product } from './models/product.entity';
import { Attribute } from './models/attribute.entity';
import { ProductPhotosModule } from './product-photos/product-photos.module';
import { AttributeTypesModule } from '../attribute-types/attribute-types.module';
import { ProductsExporter } from './products.exporter';
import { ProductsImporter } from './products.importer';
import { Shop } from '../shops/models/shop.entity';
import { User } from 'src/users/models/user.entity';
import { ShopsModule } from '../shops/shops.module';
import { Promotion } from '../promotions/models/promotion.entity';
import { NotificationsModule } from '../../notifications/notification.module';
import { RedisModule } from '../../redis/redis.module';
import { ProductApprovalController } from './product-approval.controller';
import { ProductApprovalService } from './product-approval.service';
import { CatalogVisibilityService } from './catalog-visibility.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, Attribute, User, Promotion]),
    ProductPhotosModule,
    AttributeTypesModule,
    ShopsModule,
    forwardRef(() => ShopsModule),
    NotificationsModule,
    RedisModule,
  ],
  controllers: [ProductApprovalController, ProductsController],
  providers: [ProductsService, ProductsExporter, ProductsImporter, ProductApprovalService, CatalogVisibilityService],
  exports: [
    ProductsService,
    CatalogVisibilityService,
    ProductsExporter,
    ProductsImporter,
    ProductPhotosModule,
  ],
})
export class ProductsModule {}
