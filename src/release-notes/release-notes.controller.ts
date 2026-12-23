import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReqUser } from '../auth/decorators/user.decorator';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { SuperAdminOnly } from '../super-admin/super-admin.guard';
import { NoteInput, ReleaseNotesService } from './release-notes.service';

/**
 * Notas de versão. Gestão: só o super admin (área nova, nasce trancada).
 * Consumo: admin, website e apps perguntam se há nota por ver; cada pessoa só recebe as linhas
 * do seu público e, na equipa, só as das áreas a que tem acesso.
 */
@ApiTags('release-notes')
@Controller('release-notes')
export class ReleaseNotesController {
  constructor(private readonly service: ReleaseNotesService) {}

  // ---------- consumo (sem @Roles: clientes e visitantes também perguntam) ----------

  @Get('pending')
  pending(@ReqUser() user: User, @Query('platform') platform: string, @Query('version') version?: string, @Query('device') device?: string) {
    return this.service.pending(user, platform, version, device);
  }

  @Get('feed')
  feed(@ReqUser() user: User, @Query('platform') platform: string, @Query('version') version?: string) {
    return this.service.feed(user, platform, version);
  }

  @Post(':id/seen')
  seen(@ReqUser() user: User, @Param('id', ParseIntPipe) id: number, @Body() body: { device?: string }) {
    return this.service.markSeen(user, id, body?.device);
  }

  // ---------- gestão ----------

  @Get('admin')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  list() {
    return this.service.list();
  }

  @Get('admin/areas')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  areas() {
    return this.service.areas();
  }

  @Post('admin/generate')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  generate(@ReqUser() user: User, @Body() body: { since?: string; text?: string; repoKey?: string }) {
    return this.service.generate(body || {}, user?.id);
  }

  @Get('admin/:id')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  get(@Param('id', ParseIntPipe) id: number) {
    return this.service.get(id);
  }

  @Post('admin')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  create(@ReqUser() user: User, @Body() body: NoteInput) {
    return this.service.create(body || {}, user?.id);
  }

  @Put('admin/:id')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  update(@Param('id', ParseIntPipe) id: number, @Body() body: NoteInput) {
    return this.service.update(id, body || {});
  }

  @Post('admin/:id/publish')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  publish(@Param('id', ParseIntPipe) id: number) {
    return this.service.setStatus(id, 'published');
  }

  @Post('admin/:id/unpublish')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  unpublish(@Param('id', ParseIntPipe) id: number) {
    return this.service.setStatus(id, 'draft');
  }

  @Delete('admin/:id')
  @Roles(Role.Admin)
  @SuperAdminOnly()
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}
