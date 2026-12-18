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

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parse(
  kind?: string,
  date?: string,
): { kind: 'day' | 'week'; date?: string } {
  if (date && !DATE.test(date))
    throw new BadRequestException('date deve ser AAAA-MM-DD');
  if (kind && kind !== 'day' && kind !== 'week')
    throw new BadRequestException('kind deve ser day ou week');
  return { kind: (kind as 'day' | 'week') || 'day', date };
}

@ApiTags('operation-logs')
@Controller()
export class OperationLogsReportController {
  constructor(private readonly reportService: OperationLogsReportService) {}

  /** Pré-visualização sem enviar: ?kind=day|week&date=AAAA-MM-DD&format=html|pdf */
  @Roles(Role.Admin)
  @Get('operation-logs/report/preview')
  async preview(
    @Query('kind') kind: string | undefined,
    @Query('date') date: string | undefined,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    const q = parse(kind, date);
    const { html, pdf } = await this.reportService.build(
      this.reportService.period(q.kind, q.date),
    );
    if (format === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="operacoes.pdf"');
      return res.send(pdf);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  }

  /** Quem recebe o relatório (administradores ativos) */
  @Roles(Role.Admin)
  @Get('operation-logs/report/recipients')
  async recipients() {
    return this.reportService.activeAdmins();
  }

  /** Envio manual (o botão do admin usa esta rota): ?kind=day|week&date=AAAA-MM-DD */
  @Roles(Role.Admin)
  @Post('test-operation-logs-report')
  async triggerReport(
    @Query('kind') kind?: string,
    @Query('date') date?: string,
  ) {
    const q = parse(kind, date);
    const period = this.reportService.period(q.kind, q.date);
    const sent = await this.reportService.send(period);
    return {
      message: `Relatório ${period.label} enviado a ${sent} administradores.`,
      sent,
    };
  }
}
