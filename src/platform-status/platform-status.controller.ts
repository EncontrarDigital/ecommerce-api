import { Body, Controller, Get, Put, Res } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReqUser } from '../auth/decorators/user.decorator';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { PlatformStatus } from './platform-status';
import { PlatformStatusService } from './platform-status.service';
import { SuperAdminOnly } from '../super-admin/super-admin.guard';

@ApiTags('platform')
@Controller('platform')
export class PlatformStatusController {
  constructor(private readonly service: PlatformStatusService) {}

  /** Público: site e apps perguntam aqui como se devem comportar (manutenção, avisos, versão mínima). */
  @Get('status')
  @ApiOkResponse({ description: 'Estado público da plataforma' })
  async getStatus(@Res({ passthrough: true }) res: Response): Promise<PlatformStatus> {
    res.set('Cache-Control', 'public, max-age=30');
    return this.service.getPublic();
  }

  /** Admin: estado completo, incluindo avisos inativos ou agendados. */
  @Get('status/admin')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  @ApiUnauthorizedResponse({ description: 'User not logged in' })
  @ApiForbiddenResponse({ description: 'User not authorized' })
  async getAdminStatus(): Promise<PlatformStatus> {
    return this.service.get();
  }

  @Put('status')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  @ApiUnauthorizedResponse({ description: 'User not logged in' })
  @ApiForbiddenResponse({ description: 'User not authorized' })
  async saveStatus(@Body() body: Record<string, unknown>, @ReqUser() user?: User): Promise<PlatformStatus> {
    const by = user ? [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email : null;
    return this.service.save(body, by);
  }
}
