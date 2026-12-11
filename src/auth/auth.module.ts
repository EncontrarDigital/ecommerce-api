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

@Module({
  imports: [UsersModule, CodesModule, PassportModule, RedisModule, OperationLogsModule],
  providers: [AuthService, LocalStrategy, LocalSerializer, LoginThrottleService, LoginAuditService],
  exports: [LoginAuditService],
  controllers: [AuthController],
})
export class AuthModule {}
