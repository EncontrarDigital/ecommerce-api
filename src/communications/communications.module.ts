import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FcmService } from '../notifications/fcm.service';
import { Notification } from '../notifications/models/notification.entity';
import { SettingsModule } from '../settings/settings.module';
import { LocalFilesModule } from '../local-files/local-files.module';
import { User } from '../users/models/user.entity';
import {
  communicationsConfigFactory,
  COMMUNICATIONS_CONFIG,
} from './communications.config';
import {
  CommunicationsController,
  ResendWebhookController,
} from './communications.controller';
import {
  CampaignsController,
  UnsubscribeController,
} from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { ContactsService } from './contacts.service';
import { CampaignDelivery } from './models/campaign-delivery.entity';
import { Campaign } from './models/campaign.entity';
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
      Campaign,
      CampaignDelivery,
      Notification,
      User,
    ]),
    SettingsModule,
    LocalFilesModule,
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
    FcmService,
    CampaignsService,
  ],
  controllers: [
    CommunicationsController,
    CampaignsController,
    UnsubscribeController,
    ResendWebhookController,
  ],
  exports: [ResendClient, ContactsService],
})
export class CommunicationsModule {}
