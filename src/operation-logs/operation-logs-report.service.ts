import { Injectable, Logger, Inject } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { RedisClient } from 'redis';
import { promisify } from 'util';
import { OperationLogsService } from './operation-logs.service';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { REDIS_CLIENT } from '../redis/redis.constants';
import {
  buildReport,
  luandaDay,
  renderHtml,
  renderPdf,
  ReportData,
  ReportPeriod,
} from './operation-logs-report.builder';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReportRecipient {
  id: number;
  email: string;
}

@Injectable()
export class OperationLogsReportService {
  private readonly logger = new Logger(OperationLogsReportService.name);
  private readonly redisSet: (
    key: string,
    value: string,
    mode: string,
    duration: number,
    flag: string,
  ) => Promise<string | null>;
  private readonly redisDel: (key: string) => Promise<number>;
  private logo?: Buffer;

  constructor(
    private readonly operationLogsService: OperationLogsService,
    private readonly usersService: UsersService,
    private readonly mailService: MailService,
    @InjectDataSource() private readonly db: DataSource,
    @Inject(REDIS_CLIENT) private readonly redisClient: RedisClient,
  ) {
    this.redisSet = promisify(this.redisClient.set).bind(
      this.redisClient,
    ) as any;
    this.redisDel = promisify(this.redisClient.del).bind(
      this.redisClient,
    ) as any;
  }

  /** Todos os dias às 07:00 de Luanda, com o dia anterior completo */
  @Cron('0 7 * * *', { timeZone: 'Africa/Luanda' })
  async sendDailyReport(): Promise<void> {
    const period = luandaDay(new Date(Date.now() - DAY_MS));
    // um envio por dia, mesmo com várias réplicas ou reinícios
    const lockKey = `operation-logs-report:${period.label}`;
    let acquired = false;
    try {
      acquired =
        (await this.redisSet(lockKey, '1', 'EX', 2 * 24 * 60 * 60, 'NX')) ===
        'OK';
    } catch (err) {
      this.logger.error(
        `Redis indisponível, envio sem trinco: ${(err as Error).message}`,
      );
      acquired = true;
    }
    if (!acquired) {
      this.logger.log(
        `Relatório de ${period.label} já enviado ou em envio noutra réplica.`,
      );
      return;
    }
    try {
      const sent = await this.send(period);
      this.logger.log(
        `Relatório de operações de ${period.label} enviado a ${sent} administradores.`,
      );
    } catch (err) {
      this.logger.error(
        `Relatório de operações falhou: ${(err as Error).message}`,
        (err as Error).stack,
      );
      await this.redisDel(lockKey).catch(() => 0);
    }
  }

  /** Gera o relatório de um dia (data em Luanda, AAAA-MM-DD; por omissão ontem), sem enviar */
  async build(
    date?: string,
  ): Promise<{ data: ReportData; html: string; pdf: Buffer }> {
    const period = luandaDay(
      date ? new Date(`${date}T12:00:00+01:00`) : new Date(Date.now() - DAY_MS),
    );
    const data = await this.collect(period);
    return {
      data,
      html: renderHtml(data),
      pdf: renderPdf(data, this.loadLogo()),
    };
  }

  /** Envia o relatório; devolve o número de emails enviados */
  async send(period: ReportPeriod): Promise<number> {
    const recipients = await this.activeAdmins();
    if (!recipients.length) {
      this.logger.warn(
        'Sem administradores ativos com email: relatório não enviado.',
      );
      return 0;
    }
    const data = await this.collect(period);
    const html = renderHtml(data);
    const pdf = renderPdf(data, this.loadLogo());
    const subject = `Encontrar · Operações de ${period.label}${
      data.totals.deletes ? ` · ${data.totals.deletes} apagados` : ''
    }`;
    const fileDate = period.label.split('/').reverse().join('-');
    let sent = 0;
    for (const r of recipients) {
      const ok = await this.mailService.sendMailWithAttachment({
        to: r.email,
        subject,
        text: `Relatório de operações de ${period.label}. Abra este email num programa que mostre HTML ou veja o PDF em anexo.`,
        html,
        attachments: [
          {
            filename: `operacoes-${fileDate}.pdf`,
            content: pdf,
            contentType: 'application/pdf',
          },
        ],
      });
      if (ok) sent++;
    }
    return sent;
  }

  /**
   * Administradores ativos: papel admin e conta não apagada no core (users.is_deleted).
   * Quem é desativado no admin passa ao papel "disabled" e também sai da lista.
   */
  async activeAdmins(): Promise<ReportRecipient[]> {
    const hasIsDeleted = await this.db
      .query(
        `SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_deleted' LIMIT 1`,
      )
      .then((r: any[]) => r.length > 0)
      .catch(() => false);
    const rows: Array<{ id: number; email: string }> = await this.db.query(
      `SELECT id, email FROM users
        WHERE role = 'admin' AND email IS NOT NULL AND email <> ''
        ${hasIsDeleted ? 'AND COALESCE(is_deleted, false) = false' : ''}
        ORDER BY id`,
    );
    const seen = new Set<string>();
    const out: ReportRecipient[] = [];
    for (const r of rows) {
      const email = String(r.email).trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || seen.has(email))
        continue;
      seen.add(email);
      out.push({ id: r.id, email });
    }
    return out;
  }

  private async collect(period: ReportPeriod): Promise<ReportData> {
    const previousStart = new Date(period.start.getTime() - DAY_MS);
    const [logs, previousLogs] = await Promise.all([
      this.operationLogsService.getLogsBetween(period.start, period.end),
      this.operationLogsService.getLogsBetween(previousStart, period.start),
    ]);
    const ids = Array.from(
      new Set([...logs, ...previousLogs].map((l) => l.userId).filter(Boolean)),
    );
    const users = await this.usersService.findUsersByIds(ids);
    const previous = buildReport(
      previousLogs,
      users,
      luandaDay(previousStart),
      null,
    );
    return buildReport(logs, users, period, previous.totals.team);
  }

  private loadLogo(): Buffer | undefined {
    if (this.logo) return this.logo;
    try {
      // versão pequena: o logo.png original (1664 px) fazia PDFs de 10 MB
      this.logo = fs.readFileSync(
        path.join(process.cwd(), 'public', 'logo-report.png'),
      );
    } catch {
      this.logo = undefined;
    }
    return this.logo;
  }
}
