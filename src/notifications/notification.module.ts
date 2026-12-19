// src/notifications/notifications.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from 'src/users/models/user.entity';
import { NotificationsService } from './notification.service';
import { NotificationsController } from './notification.controller';
import { Notification } from './models/notification.entity';
import { DeviceToken } from './models/device-token.entity';
import { UsersModule } from 'src/users/users.module';
import { NotificationsGateway } from 'src/notifications.gateway';
import { FcmService } from './fcm.service';
import { RedisModule } from 'src/redis';
import { PresenceModule } from 'src/presence/presence.module';

@Module({
  imports: [TypeOrmModule.forFeature([Notification, DeviceToken, User]),
    UsersModule,
    RedisModule,
    PresenceModule],
  providers: [NotificationsService, NotificationsGateway, FcmService],
  controllers: [NotificationsController],
  exports: [NotificationsService, NotificationsGateway],
})
export class NotificationsModule { }
