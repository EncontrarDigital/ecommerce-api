import { Role } from '../users/models/role.enum';
import { Roles } from '../auth/decorators/roles.decorator';
import { Controller, Post } from '@nestjs/common';
import { OperationLogsReportService } from './operation-logs-report.service';

@Controller('test-operation-logs-report')
export class OperationLogsReportController {
  constructor(private readonly reportService: OperationLogsReportService) {}

  @Roles(Role.Admin)
  @Post()
  async triggerReport() {
    console.log("")
    await this.reportService.sendWeeklyReport();
    return { message: 'Report triggered!' };
  }
} 