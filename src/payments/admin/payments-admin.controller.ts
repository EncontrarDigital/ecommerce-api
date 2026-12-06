import { Body, Controller, Get, Param, ParseIntPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReqUser } from '../../auth/decorators/user.decorator';
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import { Role } from '../../users/models/role.enum';
import { User } from '../../users/models/user.entity';
import { PaymentsAdminService } from './payments-admin.service';
import { PaymentTransactionFilterDto, ResolveReviewDto } from './dto/payment-transaction-filter.dto';

/** Pagamentos online no Admin: só admin e manager (contêm dados de pagamento dos clientes) */
@ApiTags('payments')
@Controller('payments/admin')
@UseGuards(SessionAuthGuard)
@Roles(Role.Admin, Role.Manager)
export class PaymentsAdminController {
  constructor(private readonly service: PaymentsAdminService) {}

  @Get('transactions')
  list(@Query() filters: PaymentTransactionFilterDto) {
    return this.service.list(filters);
  }

  @Get('review-count')
  reviewCount() {
    return this.service.reviewCount();
  }

  @Get('orders/:orderId/transactions')
  forOrder(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.service.forOrder(orderId);
  }

  @Patch('transactions/:id/resolve')
  resolve(@Param('id', ParseIntPipe) id: number, @Body() body: ResolveReviewDto, @ReqUser() user: User) {
    return this.service.resolve(id, body.note, user);
  }
}
