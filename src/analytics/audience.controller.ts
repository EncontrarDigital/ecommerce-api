import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../users/models/role.enum';
import { AudienceService, Channel } from './audience.service';

/** Audiência do website e das apps (PostHog) */
@Controller('analytics/audience')
export class AudienceController {
  constructor(private readonly audience: AudienceService) {}

  @Get()
  @Roles(Role.Admin, Role.Manager)
  overview(@Query('days') days?: string, @Query('channel') channel?: string) {
    const ch: Channel = channel === 'web' || channel === 'app' ? channel : 'all';
    return this.audience.overview(Number(days) || 14, ch);
  }
}
