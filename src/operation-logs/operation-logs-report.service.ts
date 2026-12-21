import { superAdminEmails } from '../super-admin/super-admin';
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
  lastFriday21,
  luandaDay,
  luandaWeek,
  renderHtml,
  reportTitle,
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

  /** Alertas: todos os dias às 07:00 de Luanda, com o dia anterior (vai sempre, mesmo sem dados) */
  @Cron('0 7 * * *', { timeZone: 'Africa/Luanda' })
  async sendDailyReport(): Promise<void> {
    await this.sendOnce(luandaDay(new Date(Date.now() - DAY_MS)));
  }

  /** Resumo semanal: sexta-feira às 21:00 de Luanda, da sexta anterior até agora */
  @Cron('0 21 * * 5', { timeZone: 'Africa/Luanda' })
  async sendWeeklyReport(): Promise<void> {
    await this.sendOnce(
      luandaWeek(lastFriday21(new Date(Date.now() + 60 * 1000))),
    );
  }

  /** Um envio por período, mesmo com várias réplicas ou reinícios */
  private async sendOnce(period: ReportPeriod): Promise<void> {
    const lockKey = `operation-logs-report:${period.kind}:${period.label}`;
    let acquired = false;
    try {
      acquired =
        (await this.redisSet(lockKey, '1', 'EX', (8 * DAY_MS) / 1000, 'NX')) ===
        'OK';
    } catch (err) {
      this.logger.error(
        `Redis indisponível, envio sem trinco: ${(err as Error).message}`,
      );
      acquired = true;
    }
    if (!acquired) {
      this.logger.log(
        `Relatório ${period.kind} ${period.label} já enviado ou em envio noutra réplica.`,
      );
      return;
    }
    try {
      const sent = await this.send(period);
      this.logger.log(
        `Relatório ${period.kind} ${period.label} enviado a ${sent} administradores.`,
      );
    } catch (err) {
      this.logger.error(
        `Relatório de operações falhou: ${(err as Error).message}`,
        (err as Error).stack,
      );
      await this.redisDel(lockKey).catch(() => 0);
    }
  }

  /**
   * Período pedido na pré-visualização ou no envio manual (datas de Luanda, AAAA-MM-DD).
   * Diário: o dia (por omissão ontem). Semanal: a semana que acaba na sexta às 21:00 dessa data.
   */
  period(kind: 'day' | 'week' = 'day', date?: string): ReportPeriod {
    if (kind === 'week') {
      const ref = date ? new Date(`${date}T23:59:00+01:00`) : new Date();
      return luandaWeek(lastFriday21(ref));
    }
    return luandaDay(
      date ? new Date(`${date}T12:00:00+01:00`) : new Date(Date.now() - DAY_MS),
    );
  }

  /** Gera o relatório sem enviar */
  async build(
    period: ReportPeriod,
  ): Promise<{ data: ReportData; html: string; pdf: Buffer }> {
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
    const subject = `Encontrar · ${reportTitle(data)} · ${period.label}`;
    const day = (d: Date) =>
      new Date(d.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
    const filename =
      period.kind === 'week'
        ? `relatorio-semanal-${day(period.start)}-a-${day(
            new Date(period.end.getTime() - 1),
          )}.pdf`
        : `relatorio-diario-${day(period.start)}.pdf`;
    // o PDF segue sempre, também no diário
    const attachments = [
      {
        filename,
        content: renderPdf(data, this.loadLogo()),
        contentType: 'application/pdf',
      },
    ];
    let sent = 0;
    for (const r of recipients) {
      const ok = await this.mailService.sendMailWithAttachment({
        to: r.email,
        subject,
        text: `${reportTitle(
          data,
        )} (${period.label}). O relatório completo segue em anexo (PDF).`,
        html,
        attachments,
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
        AND NOT (LOWER(email) = ANY($1))
        ORDER BY id`,
      // o super admin não recebe os relatórios
      [superAdminEmails()],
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
    const length = period.end.getTime() - period.start.getTime();
    const previousStart = new Date(period.start.getTime() - length);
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
      { start: previousStart, end: period.start, label: '', kind: period.kind },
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
