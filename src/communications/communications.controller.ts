import { SuperAdminOnly } from '../super-admin/super-admin.guard';
import {
  Body,
  Controller,
  Delete,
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
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { memoryStorage } from 'multer';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReqUser } from '../auth/decorators/user.decorator';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { CampaignsService } from './campaigns.service';
import { ContactsService } from './contacts.service';
import {
  ContactDto,
  ContactsQueryDto,
  ImportContactsDto,
  ListQueryDto,
  SendEmailDto,
  SenderIdentityDto,
  UpdateContactDto,
  UpdateSenderIdentityDto,
} from './dto/communications.dto';
import {
  EmailsService,
  MAX_ATTACHMENTS_BYTES,
  UploadedAttachment,
} from './emails.service';
import { RecipientsSearchService } from './recipients-search.service';
import { ResendClient } from './resend.client';
import { SendersService } from './senders.service';

/** Comunicação no admin: remetentes, email avulso e contactos externos (só admin) */
@ApiTags('communications')
@Controller('communications')
@Roles(Role.Admin)
// por agora só o super admin; os outros recebem 404
@SuperAdminOnly()
export class CommunicationsController {
  constructor(
    private readonly senders: SendersService,
    private readonly emails: EmailsService,
    private readonly contacts: ContactsService,
    private readonly recipients: RecipientsSearchService,
    private readonly resend: ResendClient,
  ) {}

  /** Estado da configuração (para o admin avisar quando o envio não está ligado) */
  @Get('status')
  status() {
    return { emailConfigured: this.resend.configured };
  }

  // ---- Remetentes ----

  @Get('senders')
  listSenders() {
    return this.senders.list();
  }

  /** Remetentes que o utilizador com sessão pode usar */
  @Get('senders/mine')
  mySenders(@ReqUser() user: User) {
    return this.senders.listForUser(user.id);
  }

  @Post('senders')
  createSender(@Body() body: SenderIdentityDto) {
    return this.senders.create(body);
  }

  @Patch('senders/:id')
  updateSender(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateSenderIdentityDto,
  ) {
    return this.senders.update(id, body);
  }

  @Delete('senders/:id')
  async removeSender(@Param('id', ParseIntPipe) id: number) {
    await this.senders.remove(id);
    return { deleted: true };
  }

  // ---- Email avulso ----

  @Post('emails')
  @UseInterceptors(
    FilesInterceptor('attachments', 10, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_ATTACHMENTS_BYTES },
    }),
  )
  sendEmail(
    @Body() body: SendEmailDto,
    @UploadedFiles() files: UploadedAttachment[] = [],
    @ReqUser() user: User,
  ) {
    return this.emails.send(body, files || [], user);
  }

  @Get('emails')
  listEmails(@Query() query: ListQueryDto) {
    return this.emails.list(query);
  }

  @Get('emails/:id')
  getEmail(@Param('id', ParseIntPipe) id: number) {
    return this.emails.get(id);
  }

  @Get('recipients')
  @Roles(Role.Admin, Role.Manager)
  searchRecipients(@Query('q') q: string) {
    return this.recipients.search(q);
  }

  // ---- Contactos externos ----

  @Get('contacts')
  listContacts(@Query() query: ContactsQueryDto) {
    return this.contacts.list(query);
  }

  @Get('contacts/tags')
  @Roles(Role.Admin, Role.Manager)
  contactTags() {
    return this.contacts.tags();
  }

  @Post('contacts')
  createContact(@Body() body: ContactDto) {
    return this.contacts.create(body);
  }

  @Post('contacts/import')
  importContacts(@Body() body: ImportContactsDto) {
    return this.contacts.import(body.csv, body.tags || []);
  }

  @Patch('contacts/:id')
  updateContact(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateContactDto,
  ) {
    return this.contacts.update(id, body);
  }

  @Delete('contacts/:id')
  async removeContact(@Param('id', ParseIntPipe) id: number) {
    await this.contacts.remove(id);
    return { deleted: true };
  }
}

@ApiTags('webhooks')
@Controller('webhooks/resend')
export class ResendWebhookController {
  constructor(
    private readonly resend: ResendClient,
    private readonly emails: EmailsService,
    private readonly campaigns: CampaignsService,
  ) {}

  /** Eventos do Resend (entregue, aberto, clique, devolvido, queixa). Assinatura inválida → 401 */
  @Post()
  @HttpCode(200)
  async event(
    @Req() req: RawBodyRequest<Request>,
    @Headers('svix-id') id?: string,
    @Headers('svix-timestamp') timestamp?: string,
    @Headers('svix-signature') signature?: string,
  ) {
    if (!this.resend.verifyWebhook(req.rawBody, { id, timestamp, signature })) {
      throw new UnauthorizedException(['invalid signature']);
    }
    const event = JSON.parse((req.rawBody as Buffer).toString('utf8'));
    await this.emails.applyEvent(event);
    await this.campaigns.applyEmailEvent(event);
    return { received: true };
  }
}
