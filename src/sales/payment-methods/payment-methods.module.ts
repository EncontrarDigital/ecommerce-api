import { Module } from '@nestjs/common';
import { PaymentMethodsService } from './payment-methods.service';
import { PaymentMethodsController } from './payment-methods.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentMethod } from './models/payment-method.entity';
import { PaymentMethodsExporter } from './payment-methods.exporter';
import { PaymentMethodsImporter } from './payment-methods.importer';
import { PaymentHealthService } from './payment-health.service';
import { RedisModule } from '../../redis/redis.module';

@Module({
  imports: [TypeOrmModule.forFeature([PaymentMethod]), RedisModule],
  providers: [
    PaymentMethodsService,
    PaymentHealthService,
    PaymentMethodsExporter,
    PaymentMethodsImporter,
  ],
  controllers: [PaymentMethodsController],
  exports: [
    PaymentMethodsService,
    PaymentHealthService,
    PaymentMethodsExporter,
    PaymentMethodsImporter,
  ],
})
export class PaymentMethodsModule {}
