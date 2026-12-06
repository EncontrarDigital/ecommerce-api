import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentTransaction } from './models/payment-transaction.entity';
import { WIPAY_CONFIG, wipayConfigFactory } from './wipay/wipay.config';
import { WipayClient } from './wipay/wipay.client';
import { WipaySignatureVerifier } from './wipay/wipay.signature';
import { WipayService } from './wipay/wipay.service';
import { WipayController, WipayWebhookController } from './wipay/wipay.controller';
import { OrdersModule } from '../sales/orders/orders.module';
import { ProductsModule } from '../catalog/products/products.module';

@Module({
  imports: [ConfigModule, TypeOrmModule.forFeature([PaymentTransaction]), OrdersModule, ProductsModule],
  providers: [
    { provide: WIPAY_CONFIG, useFactory: wipayConfigFactory, inject: [ConfigService] },
    WipayClient,
    WipaySignatureVerifier,
    WipayService,
  ],
  controllers: [WipayController, WipayWebhookController],
  exports: [WipayService],
})
export class PaymentsModule {}
