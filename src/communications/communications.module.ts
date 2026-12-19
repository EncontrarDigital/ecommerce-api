import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsModule } from '../settings/settings.module';
import { User } from '../users/models/user.entity';
import {
  communicationsConfigFactory,
  COMMUNICATIONS_CONFIG,
} from './communications.config';
import {
  CommunicationsController,
  ResendWebhookController,
} from './communications.controller';
import { ContactsService } from './contacts.service';
import { EmailsService } from './emails.service';
import { CommunicationEmail } from './models/communication-email.entity';
import { MarketingContact } from './models/marketing-contact.entity';
import { SenderIdentity } from './models/sender-identity.entity';
import { RecipientsSearchService } from './recipients-search.service';
import { ResendClient } from './resend.client';
import { SendersService } from './senders.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SenderIdentity,
      MarketingContact,
      CommunicationEmail,
      User,
    ]),
    SettingsModule,
  ],
  providers: [
    {
      provide: COMMUNICATIONS_CONFIG,
      useFactory: () => communicationsConfigFactory(),
    },
    ResendClient,
    SendersService,
    ContactsService,
    EmailsService,
    RecipientsSearchService,
  ],
  controllers: [CommunicationsController, ResendWebhookController],
  exports: [ResendClient, ContactsService],
})
export class CommunicationsModule {}
