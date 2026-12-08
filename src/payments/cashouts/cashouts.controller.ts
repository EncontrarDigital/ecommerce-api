import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  RawBodyRequest,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReqUser } from '../../auth/decorators/user.decorator';
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import { Role } from '../../users/models/role.enum';
import { User } from '../../users/models/user.entity';
import { CashoutsService } from './cashouts.service';
import { CashoutFilterDto, CreateRefundDto, CreateWithdrawalDto, ResolveCashoutDto } from './dto/cashout.dto';

/** Levantamentos WiPay no Admin: consultar admin/manager; mover dinheiro só admin */
@ApiTags('payments')
@Controller('payments/admin/cashouts')
@UseGuards(SessionAuthGuard)
@Roles(Role.Admin, Role.Manager)
export class CashoutsAdminController {
  constructor(private readonly service: CashoutsService) {}

  @Get('summary')
  summary() {
    return this.service.summary();
  }

  @Get()
  list(@Query() filters: CashoutFilterDto) {
    return this.service.list(filters);
  }

  @Get('orders/:orderId')
  forOrder(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.service.forOrder(orderId);
  }

  @Get('refund-info/:paymentTransactionId')
  refundInfo(@Param('paymentTransactionId', ParseIntPipe) id: number) {
    return this.service.refundInfo(id);
  }

  @Post('withdrawals')
  @Roles(Role.Admin)
  withdraw(@Body() body: CreateWithdrawalDto, @ReqUser() user: User) {
    return this.service.createWithdrawal(body.amount, body.note, user);
  }

  @Post('refunds')
  @Roles(Role.Admin)
  refund(@Body() body: CreateRefundDto, @ReqUser() user: User) {
    return this.service.createRefund(body, user);
  }

  @Patch(':id/resolve')
  @Roles(Role.Admin)
  resolve(@Param('id', ParseIntPipe) id: number, @Body() body: ResolveCashoutDto, @ReqUser() user: User) {
    return this.service.resolveUnknown(id, body.status, body.note, user);
  }
}

@ApiTags('webhooks')
@Controller('webhooks/wipay')
export class CashoutsWebhookController {
  constructor(private readonly service: CashoutsService) {}

  /** Resultado final do levantamento. Assinatura inválida → 401 (a WiPay volta a tentar) */
  @Post('cashouts')
  @HttpCode(200)
  async callback(@Req() req: RawBodyRequest<Request>, @Headers('signature') signature?: string) {
    const outcome = await this.service.handleCallback(req.rawBody, signature);
    if (outcome === 'invalid-signature') {
      throw new UnauthorizedException(['invalid signature']);
    }
    return { received: true };
  }
}
