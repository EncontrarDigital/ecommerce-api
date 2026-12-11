import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { UsersModule } from '../users/users.module';
import { PassportModule } from '@nestjs/passport';
import { LocalStrategy } from './local.strategy';
import { LocalSerializer } from './local.serializer';
import { CodesModule } from 'src/codes/codes.module';
import { RedisModule } from '../redis/redis.module';
import { OperationLogsModule } from '../operation-logs/operation-logs.module';
import { LoginThrottleService } from './login-throttle.service';
import { LoginAuditService } from './login-audit.service';
import { LoginAlertService } from './login-alert.service';
import { NotificationsModule } from '../notifications/notification.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [UsersModule, CodesModule, PassportModule, RedisModule, OperationLogsModule, NotificationsModule, MailModule],
  providers: [AuthService, LocalStrategy, LocalSerializer, LoginThrottleService, LoginAuditService, LoginAlertService],
  exports: [LoginAuditService],
  controllers: [AuthController],
})
export class AuthModule {}
