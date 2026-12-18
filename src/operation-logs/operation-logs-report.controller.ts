import {
  Controller,
  Get,
  Post,
  Query,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Role } from '../users/models/role.enum';
import { Roles } from '../auth/decorators/roles.decorator';
import { OperationLogsReportService } from './operation-logs-report.service';
import { luandaDay } from './operation-logs-report.builder';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

@ApiTags('operation-logs')
@Controller()
export class OperationLogsReportController {
  constructor(private readonly reportService: OperationLogsReportService) {}

  /** Pré-visualização sem enviar emails: ?date=AAAA-MM-DD&format=html|pdf */
  @Roles(Role.Admin)
  @Get('operation-logs/report/preview')
  async preview(
    @Query('date') date: string | undefined,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    if (date && !DATE.test(date))
      throw new BadRequestException('date deve ser AAAA-MM-DD');
    const { html, pdf, data } = await this.reportService.build(date);
    if (format === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="operacoes-${data.period.label
          .split('/')
          .reverse()
          .join('-')}.pdf"`,
      );
      return res.send(pdf);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  }

  /** Lista de quem recebe o relatório (administradores ativos) */
  @Roles(Role.Admin)
  @Get('operation-logs/report/recipients')
  async recipients() {
    return this.reportService.activeAdmins();
  }

  /** Envio manual (o botão do admin usa esta rota): ontem ou ?date=AAAA-MM-DD */
  @Roles(Role.Admin)
  @Post('test-operation-logs-report')
  async triggerReport(@Query('date') date?: string) {
    if (date && !DATE.test(date))
      throw new BadRequestException('date deve ser AAAA-MM-DD');
    const period = luandaDay(
      date
        ? new Date(`${date}T12:00:00+01:00`)
        : new Date(Date.now() - 24 * 60 * 60 * 1000),
    );
    const sent = await this.reportService.send(period);
    return {
      message: `Relatório de ${period.label} enviado a ${sent} administradores.`,
      sent,
    };
  }
}
