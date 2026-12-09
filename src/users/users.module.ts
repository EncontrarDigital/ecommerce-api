import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './models/user.entity';
import { UsersExporter } from './users.exporter';
import { UsersImporter } from './users.importer';
import { CustomersOverviewService } from './customers-overview.service';

@Module({
  imports: [TypeOrmModule.forFeature([User])],
  controllers: [UsersController],
  providers: [UsersService, UsersExporter, UsersImporter, CustomersOverviewService],
  exports: [UsersService, UsersExporter, UsersImporter],
})
export class UsersModule {}
