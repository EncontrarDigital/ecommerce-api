import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReqUser } from '../../auth/decorators/user.decorator';
import { Role } from '../../users/models/role.enum';
import { User } from '../../users/models/user.entity';
import { ApprovalStatus } from './product-approval';
import { ProductApprovalService } from './product-approval.service';

@ApiTags('Products approval')
@Controller('products-approval')
export class ProductApprovalController {
  constructor(private readonly service: ProductApprovalService) {}

  @Get()
  @Roles(Role.Admin, Role.Manager)
  list(@Query('status') status?: ApprovalStatus) {
    return this.service.list(status || 'pending');
  }

  @Get('count')
  @Roles(Role.Admin, Role.Manager)
  count() {
    return this.service.count();
  }

  @Post('approve')
  @Roles(Role.Admin, Role.Manager)
  approve(@Body('ids') ids: number[], @ReqUser() user: User) {
    return this.service.decide(ids, 'approve', user);
  }

  @Post('reject')
  @Roles(Role.Admin, Role.Manager)
  reject(@Body('ids') ids: number[], @Body('reason') reason: string, @ReqUser() user: User) {
    return this.service.decide(ids, 'reject', user, reason);
  }
}
