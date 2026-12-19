import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import {
  COMMUNICATIONS_CONFIG,
  CommunicationsConfig,
} from './communications.config';

export interface ResendEmailRequest {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
  headers?: Record<string, string>;
  tags?: { name: string; value: string }[];
}

export type ResendSendResult =
  | { ok: true; id: string }
  | { ok: false; status: number; error: string };

/** Tolerância do carimbo de tempo do webhook (proteção contra reenvio de pedidos antigos) */
const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

/** Cliente mínimo da API do Resend (HTTP, sem SDK) */
@Injectable()
export class ResendClient {
  private readonly logger = new Logger(ResendClient.name);

  constructor(
    @Inject(COMMUNICATIONS_CONFIG)
    private readonly config: CommunicationsConfig,
  ) {}

  get configured(): boolean {
    return !!this.config.resendApiKey;
  }

  async send(
    req: ResendEmailRequest,
    idempotencyKey?: string,
  ): Promise<ResendSendResult> {
    const body = {
      from: req.from,
      to: req.to,
      cc: req.cc?.length ? req.cc : undefined,
      bcc: req.bcc?.length ? req.bcc : undefined,
      reply_to: req.replyTo || undefined,
      subject: req.subject,
      html: req.html,
      text: req.text,
      headers: req.headers,
      tags: req.tags,
      attachments: req.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content.toString('base64'),
        content_type: a.contentType,
      })),
    };
    try {
      const res = await fetch(`${this.config.resendApiUrl}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.resendApiKey}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && json?.id) return { ok: true, id: json.id };
      return {
        ok: false,
        status: res.status,
        error: json?.message || json?.name || `HTTP ${res.status}`,
      };
    } catch (e) {
      this.logger.error(`Resend send failed: ${e?.message}`);
      return { ok: false, status: 0, error: e?.message || 'network error' };
    }
  }

  /**
   * Envio em lote (até 100 emails por chamada, sem anexos). Devolve os ids pela mesma ordem.
   * Uma falha recusa o lote inteiro.
   */
  async sendBatch(
    reqs: ResendEmailRequest[],
    idempotencyKey?: string,
  ): Promise<{ ok: true; ids: string[] } | { ok: false; status: number; error: string }> {
    const body = reqs.map((req) => ({
      from: req.from,
      to: req.to,
      reply_to: req.replyTo || undefined,
      subject: req.subject,
      html: req.html,
      text: req.text,
      headers: req.headers,
      tags: req.tags,
    }));
    try {
      const res = await fetch(`${this.config.resendApiUrl}/emails/batch`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.resendApiKey}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      const json: any = await res.json().catch(() => ({}));
      const ids: string[] = Array.isArray(json?.data)
        ? json.data.map((d: any) => d?.id)
        : [];
      if (res.ok && ids.length === reqs.length) return { ok: true, ids };
      return {
        ok: false,
        status: res.status,
        error: json?.message || json?.name || `HTTP ${res.status}`,
      };
    } catch (e) {
      this.logger.error(`Resend batch failed: ${e?.message}`);
      return { ok: false, status: 0, error: e?.message || 'network error' };
    }
  }

  /**
   * Valida a assinatura do webhook (formato Svix, usado pelo Resend):
   * HMAC-SHA256 de "<svix-id>.<svix-timestamp>.<corpo>" com o segredo whsec_ (base64).
   */
  verifyWebhook(
    rawBody: Buffer | undefined,
    headers: { id?: string; timestamp?: string; signature?: string },
    nowSeconds = Math.floor(Date.now() / 1000),
  ): boolean {
    const secret = this.config.resendWebhookSecret;
    if (
      !secret ||
      !rawBody ||
      !headers.id ||
      !headers.timestamp ||
      !headers.signature
    )
      return false;
    const ts = Number(headers.timestamp);
    if (
      !Number.isFinite(ts) ||
      Math.abs(nowSeconds - ts) > WEBHOOK_TOLERANCE_SECONDS
    )
      return false;
    const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const expected = createHmac('sha256', key)
      .update(`${headers.id}.${headers.timestamp}.${rawBody.toString('utf8')}`)
      .digest();
    return headers.signature.split(' ').some((part) => {
      const [version, sig] = part.split(',');
      if (version !== 'v1' || !sig) return false;
      const given = Buffer.from(sig, 'base64');
      return (
        given.length === expected.length && timingSafeEqual(given, expected)
      );
    });
  }
}
