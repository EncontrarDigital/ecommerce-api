import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentTransaction } from './models/payment-transaction.entity';
import { WipayCashout } from './models/wipay-cashout.entity';
import { CashoutsService } from './cashouts/cashouts.service';
import { CashoutsAdminController, CashoutsWebhookController } from './cashouts/cashouts.controller';
import { WIPAY_CONFIG, wipayConfigFactory } from './wipay/wipay.config';
import { WipayClient } from './wipay/wipay.client';
import { WipaySignatureVerifier } from './wipay/wipay.signature';
import { WipayTokenStore } from './wipay/wipay.token-store';
import { RedisModule } from '../redis/redis.module';
import { WipayService } from './wipay/wipay.service';
import { WipayController, WipayWebhookController } from './wipay/wipay.controller';
import { PaymentsAdminService } from './admin/payments-admin.service';
import { PaymentsAdminController } from './admin/payments-admin.controller';
import { OrdersModule } from '../sales/orders/orders.module';
import { ProductsModule } from '../catalog/products/products.module';
import { PaymentMethodsModule } from '../sales/payment-methods/payment-methods.module';
import { NotificationsModule } from '../notifications/notification.module';

@Module({
  imports: [ConfigModule, RedisModule, TypeOrmModule.forFeature([PaymentTransaction, WipayCashout]), OrdersModule, ProductsModule, PaymentMethodsModule, NotificationsModule],
  providers: [
    { provide: WIPAY_CONFIG, useFactory: wipayConfigFactory, inject: [ConfigService] },
    WipayClient,
    WipayTokenStore,
    WipaySignatureVerifier,
    WipayService,
    PaymentsAdminService,
    CashoutsService,
  ],
  controllers: [
    WipayController,
    WipayWebhookController,
    PaymentsAdminController,
    CashoutsAdminController,
    CashoutsWebhookController,
  ],
  exports: [WipayService],
})
export class PaymentsModule {}
