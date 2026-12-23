import {
  Inject,
  MiddlewareConsumer,
  Module,
  ValidationPipe,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import configuration from './config/configuration';
import { APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import passport from 'passport';
import createRedisStore from 'connect-redis';
import { RedisClient } from 'redis';
import { RedisModule, REDIS_CLIENT } from './redis';
import { LoginAuditService } from './auth/login-audit.service';
import { adminSessionLimits, ADMIN_IDLE_MS } from './auth/admin-session';
import { RolesGuard } from './auth/guards/roles.guard';
import { PermissionsModule } from './permissions/permissions.module';
import { HideCostFieldsInterceptor } from './common/hide-cost-fields.interceptor';
import { LocalFilesModule } from './local-files/local-files.module';
import { ServiceErrorInterceptor } from './errors/service-error.interceptor';
import { WishlistsModule } from './wishlists/wishlists.module';
import { SettingsModule } from './settings/settings.module';
import { ReleaseNotesModule } from './release-notes/release-notes.module';
import { PlatformStatusModule } from './platform-status/platform-status.module';
import { SuperAdminModule } from './super-admin/super-admin.module';
import { schema } from './config/configuration.schema';
import { CatalogModule } from './catalog/catalog.module';
import { SalesModule } from './sales/sales.module';
import { FeaturesEnabledGuard } from './settings/guards/features-enabled.guard';
import { ImportExportModule } from './import-export/import-export.module';
import { PagesModule } from './pages/pages.module';
import { CartsModule } from './carts/carts.module';
import { DashboardModule } from './utilitarios/dashboard/dashboard.module';
import { NotificationsModule } from './notifications/notification.module';
import { AddressModule } from './address/address.module';
import { FeedbackModule } from './feedback/feedback.module';
import { OperationLogsModule } from './operation-logs/operation-logs.module';
import { ScheduleModule } from '@nestjs/schedule';
import { SplashScreensModule } from './splash-screens/splash-screens.module';
import { BannersModule } from './banners/banners.module';
import { HealthModule } from './health/health.module';
import { AppStoresModule } from './app-stores/app-stores.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { PaymentsModule } from './payments/payments.module';
import { DeliverySettingsModule } from './delivery-settings/delivery-settings.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { SearchTagsModule } from './search-tags/search-tags.module';
import { ConfigAppModule } from './config/config.module';
import { ChatModule } from './chat/chat.module';
import { CommunicationsModule } from './communications/communications.module';

import { ShopPortalModule } from './shop-portal/shop-portal.module';
@Module({
  imports: [
    PermissionsModule,
    ConfigModule.forRoot({
      ignoreEnvFile: true,
      isGlobal: true,
      validationSchema: schema,
      load: [configuration],
    }),
    // Serve static files from public directory at /static path
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'public'),
      serveRoot: '/static',
      serveStaticOptions: {
        index: false,
        cacheControl: true,
        maxAge: 86400000, // 24 hours in milliseconds
        setHeaders: (res, path) => {
          // Add CORS headers for static files (animations, etc)
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        },
      },
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('postgres.host'),
        port: configService.get<number>('postgres.port'),
        username: configService.get<string>('postgres.username'),
        password: configService.get<string>('postgres.password'),
        database: configService.get<string>('postgres.database'),
        extra: {
          statement_timeout: 0,
        },
        entities: [],
        synchronize: false,
        autoLoadEntities: true,
        keepConnectionAlive: true,
        dropSchema: false,
      }),
      inject: [ConfigService],
    }),
    ScheduleModule.forRoot(),
    RedisModule,
    AuthModule,
    UsersModule,
    SettingsModule,
    PlatformStatusModule,
    ReleaseNotesModule,
    SuperAdminModule,
    LocalFilesModule,
    CatalogModule,
    ShopPortalModule,
    SalesModule,
    DashboardModule,
    WishlistsModule,
    ImportExportModule,
    PagesModule,
    CartsModule,
    NotificationsModule,
    AddressModule,
    FeedbackModule,
    OperationLogsModule,
    SplashScreensModule,
    BannersModule,
    HealthModule,
    WebhooksModule,
    AppStoresModule,
    PaymentsModule,
    DeliverySettingsModule,
    SearchTagsModule,
    AnalyticsModule,
    ConfigAppModule,
    ChatModule,
    CommunicationsModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: () =>
        new ValidationPipe({
          whitelist: true,
          transform: true,
          transformOptions: {
            enableImplicitConversion: true, // ← Converte strings para números automaticamente
          },
        }),
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: FeaturesEnabledGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ServiceErrorInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: HideCostFieldsInterceptor,
    },
  ],
})
export class AppModule {
  constructor(
    private readonly configService: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redisClient: RedisClient,
    private readonly loginAudit: LoginAuditService,
  ) {}

  configure(consumer: MiddlewareConsumer) {
    const session = require('express-session');
    const RedisStore = createRedisStore(session);

    const sessionMiddleware = (req, res, next) => {
      const isAdmin = req.headers.origin?.includes('admin') || req.headers.referer?.includes('admin') || req.headers.referer?.includes('5000');
      req.isAdmin = isAdmin;
      const nodeEnv = this.configService.get<string>('nodeEnv');
      const sessionDomain = this.configService.get<string>('session.domain');
      
      session({
        store: new RedisStore({ client: this.redisClient }),
        secret: this.configService.get<string>('session.secret', ''),
        resave: false,
        saveUninitialized: false,
        // Admin: a sessão expira ao fim de 30 min sem pedidos (cada pedido renova o prazo)
        rolling: !!isAdmin,
        name: (process.env.SESSION_COOKIE_PREFIX || '') + (isAdmin ? 'admin.sid' : 'store.sid'),
        cookie: {
          httpOnly: true,
          secure: nodeEnv === 'production',
          sameSite: nodeEnv === 'production' ? 'none' : 'lax',
          maxAge: isAdmin ? ADMIN_IDLE_MS : this.configService.get<number>('session.maxAge'),
          path: '/',
          domain: process.env.SESSION_COOKIE_DOMAIN || (nodeEnv === 'production' ? '.encontrarshopping.com' : sessionDomain),
        },
      })(req, res, next);

      // Debug logging for production
      if (nodeEnv === 'production') {
        // console.log('Session Debug:', {
        //   origin: req.headers.origin,
        //   referer: req.headers.referer,
        //   host: req.headers.host,
        //   isAdmin,
        //   sessionDomain,
        //   secure: nodeEnv === 'production',
        //   sameSite: nodeEnv === 'production' ? 'none' : 'lax',
        //   domain: nodeEnv === 'production' ? '.encontrarshopping.com' : sessionDomain,
        // });
      }
    };

    consumer
      .apply(sessionMiddleware, passport.initialize(), passport.session(), adminSessionLimits(this.loginAudit))
      .forRoutes('*');
  }
}
