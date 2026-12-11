import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import { PaymentMethodsService } from './payment-methods.service';
import { PaymentMethod } from './models/payment-method.entity';
import { PaymentMethodDto } from './dto/payment-method.dto';
import { PaymentMethodStatusDto } from './dto/payment-method-status.dto';
import { PaymentHealth, PaymentHealthService } from './payment-health.service';
import { Role } from '../../users/models/role.enum';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  // ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  // ApiUnauthorizedResponse,
} from '@nestjs/swagger';

@ApiTags('payment methods')
@Controller('payment-methods')
export class PaymentMethodsController {
  constructor(
    private readonly paymentMethodsService: PaymentMethodsService,
    private readonly health: PaymentHealthService,
  ) {}

  /** Estado da pausa automática do pagamento online (falhas seguidas da WiPay) */
  @Roles(Role.Admin, Role.Manager)
  @Get('online-health')
  async getOnlineHealth(): Promise<PaymentHealth> {
    return this.health.status();
  }

  /** Reativar o pagamento online já, sem esperar pelo fim da pausa */
  @Roles(Role.Admin, Role.Manager)
  @Post('online-health/reset')
  async resetOnlineHealth(): Promise<PaymentHealth> {
    await this.health.reset();
    return this.health.status();
  }

  @Get()
  @ApiOkResponse({
    type: [PaymentMethod],
    description: 'Payment methods available on the website',
  })
  async getPaymentMethods(): Promise<PaymentMethod[]> {
    return this.paymentMethodsService.getWebMethods();
  }

  @Roles(Role.Admin, Role.Manager)
  @Get('all')
  @ApiOkResponse({
    type: [PaymentMethod],
    description: 'All payment methods, including disabled ones (admin)',
  })
  async getAllPaymentMethods(): Promise<PaymentMethod[]> {
    return this.paymentMethodsService.getMethods();
  }

  @Roles(Role.Admin, Role.Manager)
  @Patch(':id/status')
  @ApiNotFoundResponse({ description: 'Payment method not found' })
  @ApiOkResponse({ type: PaymentMethod, description: 'Payment method enabled/disabled per channel' })
  async setPaymentMethodStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() status: PaymentMethodStatusDto,
  ): Promise<PaymentMethod> {
    return this.paymentMethodsService.setStatus(id, status);
  }

  @Roles(Role.Admin)
  @Post()
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiBadRequestResponse({ description: 'Invalid payment method data' })
  @ApiCreatedResponse({
    type: PaymentMethod,
    description: 'Payment method created',
  })
  async createPaymentMethod(
    @Body() methodData: PaymentMethodDto,
  ): Promise<PaymentMethod> {
    return this.paymentMethodsService.createMethod(methodData);
  }

  @Roles(Role.Admin)
  @Put(':id')
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiNotFoundResponse({ description: 'Payment method not found' })
  @ApiBadRequestResponse({ description: 'Invalid payment method data' })
  @ApiOkResponse({ type: PaymentMethod, description: 'Payment method updated' })
  async updatePaymentMethod(
    @Param('id', ParseIntPipe) id: number,
    @Body() methodData: PaymentMethodDto,
  ): Promise<PaymentMethod> {
    return await this.paymentMethodsService.updateMethod(id, methodData);
  }

  @Roles(Role.Admin)
  @Delete(':id')
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiNotFoundResponse({ description: 'Payment method not found' })
  @ApiOkResponse({ description: 'Payment method deleted' })
  async deletePaymentMethod(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    await this.paymentMethodsService.deleteMethod(id);
  }
}
