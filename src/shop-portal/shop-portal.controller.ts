import { Body, Controller, Get, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReqUser } from '../auth/decorators/user.decorator';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { UpdateMyShopDto } from './dto/update-my-shop.dto';
import { ShopPortalService } from './shop-portal.service';

/** Área da loja (lojista): só vê e muda a própria loja */
@ApiTags('my-shop')
@Controller('my-shop')
@UseGuards(SessionAuthGuard)
@Roles(Role.Sales)
export class ShopPortalController {
  constructor(private readonly service: ShopPortalService) {}

  @Get()
  profile(@ReqUser() user: User) {
    return this.service.profile(user);
  }

  @Patch()
  update(@ReqUser() user: User, @Body() dto: UpdateMyShopDto) {
    return this.service.updateProfile(user, dto);
  }

  @Get('summary')
  summary(@ReqUser() user: User) {
    return this.service.summary(user);
  }

  @Get('orders')
  orders(@ReqUser() user: User, @Query('status') status?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.service.orders(user, { status, from, to });
  }
}
