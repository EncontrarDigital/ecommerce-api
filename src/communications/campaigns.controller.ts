import { SuperAdminOnly } from '../super-admin/super-admin.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { assertImage } from '../catalog/categories/category-photos/category-photos.controller';
import { LocalFilesService } from '../local-files/local-files.service';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReqUser } from '../auth/decorators/user.decorator';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { escapeHtml, verifyUnsubscribeToken } from './campaign-content';
import { CampaignsService } from './campaigns.service';
import { Inject } from '@nestjs/common';
import {
  COMMUNICATIONS_CONFIG,
  CommunicationsConfig,
} from './communications.config';
import {
  AudiencePreviewDto,
  CampaignDto,
  CampaignListQueryDto,
  CreateCampaignDto,
  SendCampaignDto,
} from './dto/campaigns.dto';

/** Campanhas por push, caixa de notificações e email (admin e manager) */
@ApiTags('communications')
@Controller('communications/campaigns')
@Roles(Role.Admin, Role.Manager)
// por agora só o super admin; os outros recebem 404
@SuperAdminOnly()
export class CampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly files: LocalFilesService,
  ) {}

  /** Remetente usado nas campanhas (mostrado no editor) */
  @Get('sender')
  sender() {
    return this.campaigns.senderInfo();
  }

  /** Imagem para o corpo do email: JPEG até 1200 px, devolve o endereço público */
  @Post('images')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadImage(@UploadedFile() file: Express.Multer.File) {
    assertImage(file);
    const path = await this.files.uploadImage(
      { fieldname: file.fieldname, originalname: file.originalname, mimetype: file.mimetype, buffer: file.buffer, size: file.size },
      'campaigns',
      file.originalname.replace(/\.[^.]+$/, ''),
      1200,
      'jpeg',
    );
    return { path, url: this.files.publicUrl(path) };
  }

  @Get()
  list(@Query() query: CampaignListQueryDto) {
    return this.campaigns.list(query);
  }

  @Post('audience/preview')
  @HttpCode(200)
  preview(@Body() body: AudiencePreviewDto) {
    return this.campaigns.preview(body.audience, body.channels || []);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.campaigns.get(id);
  }

  @Get(':id/stats')
  stats(@Param('id', ParseIntPipe) id: number) {
    return this.campaigns.stats(id);
  }

  @Post()
  create(@Body() body: CreateCampaignDto, @ReqUser() user: User) {
    return this.campaigns.create(body, user);
  }

  /** Cria um rascunho novo com o conteúdo desta campanha */
  @Post(':id/duplicate')
  duplicate(@Param('id', ParseIntPipe) id: number, @ReqUser() user: User) {
    return this.campaigns.duplicate(id, user);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: CampaignDto) {
    return this.campaigns.update(id, body);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    await this.campaigns.remove(id);
    return { deleted: true };
  }

  @Post(':id/test')
  @HttpCode(200)
  test(@Param('id', ParseIntPipe) id: number, @ReqUser() user: User) {
    return this.campaigns.sendTest(id, user);
  }

  @Post(':id/send')
  @HttpCode(200)
  send(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SendCampaignDto,
    @ReqUser() user: User,
  ) {
    return this.campaigns.send(id, user, body?.scheduledAt, body?.recurrence);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseIntPipe) id: number) {
    return this.campaigns.cancel(id);
  }
}

const page = (title: string, body: string) =>
  `<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(
    title,
  )}</title></head><body style="margin:0;background:#f4f4f5;font-family:Helvetica,Arial,sans-serif;color:#1f2937">
<div style="max-width:480px;margin:48px auto;background:#fff;border-radius:8px;overflow:hidden">
<div style="background:#DC9E00;color:#fff;font-weight:bold;font-size:20px;padding:16px 24px">Encontrar Shopping</div>
<div style="padding:24px;line-height:1.55">${body}</div></div></body></html>`;

/**
 * Cancelar subscrição (público, sem login). O GET só mostra a confirmação, para os
 * antivírus que abrem as ligações não cancelarem por engano; o POST cancela
 * (também usado pelo "cancelar com um clique" do Gmail, RFC 8058).
 */
@ApiTags('communications')
@Controller('communications/unsubscribe')
export class UnsubscribeController {
  constructor(
    private readonly campaigns: CampaignsService,
    @Inject(COMMUNICATIONS_CONFIG)
    private readonly config: CommunicationsConfig,
  ) {}

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  confirm(@Query('t') t: string) {
    if (!verifyUnsubscribeToken(t, this.config.unsubscribeSecret))
      return page('Ligação inválida', '<p>Esta ligação não é válida ou está incompleta.</p>');
    return page(
      'Cancelar subscrição',
      `<p style="margin-top:0">Queres deixar de receber emails de novidades e promoções da Encontrar Shopping?</p>
<p style="color:#6b7280;font-size:14px">Continuas a receber os emails das tuas encomendas, faturas e códigos de acesso.</p>
<form method="post" action="?t=${encodeURIComponent(t)}"><button type="submit" style="background:#DC9E00;color:#fff;border:0;border-radius:6px;padding:12px 20px;font-size:15px;cursor:pointer">Cancelar subscrição</button></form>`,
    );
  }

  @Post()
  @HttpCode(200)
  @Header('Content-Type', 'text/html; charset=utf-8')
  async unsubscribe(@Query('t') t: string) {
    const key = verifyUnsubscribeToken(t, this.config.unsubscribeSecret);
    if (!key || !(await this.campaigns.unsubscribe(key)))
      return page('Ligação inválida', '<p>Esta ligação não é válida ou está incompleta.</p>');
    return page(
      'Subscrição cancelada',
      '<p style="margin-top:0"><strong>Feito.</strong> Já não vais receber emails de novidades e promoções.</p><p style="color:#6b7280;font-size:14px">Os emails das tuas encomendas continuam a chegar.</p>',
    );
  }
}
