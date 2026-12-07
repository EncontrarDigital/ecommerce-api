import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Address } from '../../address/models/address.entity';
import { Order } from '../orders/models/order.entity';
import { OrdersModule } from '../orders/orders.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { ProductsModule } from '../../catalog/products/products.module';
import { OrderImportController } from './order-import.controller';
import { OrderImportService } from './order-import.service';

@Module({
  imports: [TypeOrmModule.forFeature([Address, Order]), OrdersModule, PaymentMethodsModule, ProductsModule],
  providers: [OrderImportService],
  controllers: [OrderImportController],
})
export class OrderImportModule {}
