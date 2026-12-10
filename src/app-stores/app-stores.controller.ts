import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../users/models/role.enum';
import { AppStoresService } from './app-stores.service';

@ApiTags('App stores')
@Controller('app-stores')
export class AppStoresController {
  constructor(private readonly service: AppStoresService) {}

  @Get('overview')
  @Roles(Role.Admin, Role.Manager)
  overview(@Query('from') from: string, @Query('to') to: string) {
    return this.service.overview(from, to);
  }

  @Get('reviews')
  @Roles(Role.Admin, Role.Manager)
  reviews(@Query() q: { platform?: string; unanswered?: string; rating?: string }) {
    return this.service.listReviews(q);
  }

  @Post('reviews/:platform/:id/reply')
  @Roles(Role.Admin, Role.Manager)
  reply(@Param('platform') platform: string, @Param('id') id: string, @Body('text') text: string) {
    return this.service.reply(platform, id, text);
  }

  @Post('sync')
  @HttpCode(202)
  @Roles(Role.Admin)
  async sync() {
    const started = await this.service.sync('manual');
    return { started };
  }
}
