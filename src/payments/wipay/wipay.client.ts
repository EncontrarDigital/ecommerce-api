import { Inject, Injectable, Logger } from '@nestjs/common';
import * as https from 'https';
import * as http from 'http';
import { URL } from 'url';
import { WIPAY_CONFIG, WipayConfig } from './wipay.config';

export type WipayScope = 'payment' | 'signature';

export interface WipayHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface WipayPaymentRequest {
  amount: string;
  currency: string;
  customer: string;
  reference_id: string;
  callback_url: string;
  success_url?: string;
  failure_url?: string;
  parent_payment_id?: string;
}

export type WipayPaymentResult =
  | { ok: true; checkoutUrl: string }
  | { ok: false; status: number; code: string; message: string; retryAfter?: number };

export interface WipayCashoutRequest {
  reference_id: string;
  amount: string;
  iban: string;
  callback_url: string;
}

export type WipayCashoutResult =
  | { ok: true; id: string; status: string }
  /** unknown: sem resposta (timeout/5xx), o levantamento pode ter sido criado */
  | {
      ok: false;
      unknown: boolean;
      status: number;
      code: string;
      message: string;
      retryAfter?: number;
      remaining?: string;
    };

interface CachedToken {
  token: string;
  expiresAt: number;
}

/** Margem para renovar o token antes de expirar */
const TOKEN_RENEW_MARGIN_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Cliente HTTP da WiPay (https://developer.wipay.ao).
 * - OAuth2 client_credentials, tokens em cache por scope (payment 1h, signature 24h).
 * - POST /v1/hosts/payments responde 303: lemos o header location sem seguir o redirect.
 */
@Injectable()
export class WipayClient {
  private readonly logger = new Logger(WipayClient.name);
  private readonly tokens = new Map<WipayScope, CachedToken>();
  private readonly inflight = new Map<WipayScope, Promise<string>>();

  constructor(@Inject(WIPAY_CONFIG) private readonly config: WipayConfig) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.enabled && this.config.clientId && this.config.clientSecret && this.config.callbackUrl,
    );
  }

  async getToken(scope: WipayScope, forceRefresh = false): Promise<string> {
    const cached = this.tokens.get(scope);
    if (!forceRefresh && cached && cached.expiresAt - TOKEN_RENEW_MARGIN_MS > Date.now()) {
      return cached.token;
    }
    // Evita pedir vários tokens ao mesmo tempo
    const pending = this.inflight.get(scope);
    if (pending && !forceRefresh) {
      return pending;
    }
    const request = this.requestToken(scope).finally(() => this.inflight.delete(scope));
    this.inflight.set(scope, request);
    return request;
  }

  /** Pede SEMPRE um token novo de assinatura (cada pedido invalida o anterior na WiPay): usar só via WipayTokenStore */
  async requestSignatureToken(): Promise<{ token: string; expiresAt: number }> {
    const token = await this.requestToken('signature');
    return { token, expiresAt: this.tokens.get('signature')?.expiresAt ?? Date.now() + 86_400_000 };
  }

  async createPayment(payload: WipayPaymentRequest): Promise<WipayPaymentResult> {
    let token = await this.getToken('payment');
    let res = await this.post('/v1/hosts/payments', payload, token);
    if (res.status === 401) {
      // Token revogado/expirado antes do previsto: renova uma vez
      token = await this.getToken('payment', true);
      res = await this.post('/v1/hosts/payments', payload, token);
    }

    if (res.status === 303 || res.status === 302 || res.status === 301) {
      const location = this.header(res, 'location');
      if (location && /^https:\/\//i.test(location)) {
        return { ok: true, checkoutUrl: location };
      }
      return { ok: false, status: res.status, code: 'NO_LOCATION', message: 'WiPay não devolveu o link do checkout' };
    }

    const parsed = this.safeJson(res.body);
    const retryAfter = Number(this.header(res, 'retry-after') || parsed?.retry_after) || undefined;
    return {
      ok: false,
      status: res.status,
      code: String(parsed?.code || parsed?.data?.account?.code || res.status),
      message: this.describeError(parsed) || `HTTP ${res.status}`,
      retryAfter,
    };
  }

  /** POST /v1/hosts/cashouts: 202 = em fila; o resultado chega no callback */
  async createCashout(payload: WipayCashoutRequest): Promise<WipayCashoutResult> {
    let res: WipayHttpResponse;
    try {
      let token = await this.getToken('payment');
      res = await this.post('/v1/hosts/cashouts', payload, token);
      if (res.status === 401) {
        token = await this.getToken('payment', true);
        res = await this.post('/v1/hosts/cashouts', payload, token);
      }
    } catch (error) {
      // Timeout/rede depois de enviar: não sabemos se a WiPay criou o levantamento
      return { ok: false, unknown: true, status: 0, code: 'NETWORK', message: (error as Error).message };
    }

    const parsed = this.safeJson(res.body);
    if (res.status === 202 || res.status === 200 || res.status === 201) {
      if (parsed?.id) {
        return { ok: true, id: String(parsed.id), status: String(parsed.status || 'requested') };
      }
      return { ok: false, unknown: true, status: res.status, code: 'NO_ID', message: 'WiPay não devolveu o id do levantamento' };
    }
    return {
      ok: false,
      unknown: res.status >= 500,
      status: res.status,
      code: String(parsed?.code || parsed?.data?.account?.code || res.status),
      message: this.describeError(parsed) || `HTTP ${res.status}`,
      retryAfter: Number(this.header(res, 'retry-after') || parsed?.retry_after) || undefined,
      remaining: parsed?.remaining !== undefined ? String(parsed.remaining) : undefined,
    };
  }

  private async requestToken(scope: WipayScope): Promise<string> {
    if (!this.config.clientId || !this.config.clientSecret) {
      throw new Error('WiPay: WIPAY_CLIENT_ID/WIPAY_CLIENT_SECRET não configurados');
    }
    const res = await this.post('/v1/credentials/token', {
      grant_type: 'client_credentials',
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      scope,
    });
    const body = this.safeJson(res.body);
    if (res.status !== 200 || !body?.access_token) {
      this.logger.error(`WiPay token (${scope}) falhou: HTTP ${res.status}`);
      throw new Error(`WiPay: não foi possível obter token (${scope}), HTTP ${res.status}`);
    }
    const expiresIn = Number(body.expires_in) || (scope === 'payment' ? 3600 : 86400);
    this.tokens.set(scope, { token: body.access_token, expiresAt: Date.now() + expiresIn * 1000 });
    return body.access_token;
  }

  /** POST JSON sem seguir redirects (o módulo https nunca os segue) */
  protected post(path: string, payload: unknown, bearer?: string): Promise<WipayHttpResponse> {
    const url = new URL(path, this.config.apiUrl);
    const data = JSON.stringify(payload);
    return new Promise((resolve, reject) => {
      const req = https.request(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Content-Length': Buffer.byteLength(data),
            ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          },
          timeout: REQUEST_TIMEOUT_MS,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () =>
            resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
          );
        },
      );
      req.on('timeout', () => req.destroy(new Error('WiPay: timeout')));
      req.on('error', reject);
      req.write(data);
      req.end();
    });
  }

  private header(res: WipayHttpResponse, name: string): string | undefined {
    const v = res.headers[name];
    return Array.isArray(v) ? v[0] : v;
  }

  private safeJson(body: string): any {
    try {
      return body ? JSON.parse(body) : null;
    } catch {
      return null;
    }
  }

  /** Normaliza os vários formatos de erro da WiPay numa mensagem */
  private describeError(body: any): string | undefined {
    if (!body) return undefined;
    if (typeof body.message === 'string') return body.message;
    if (body.message && typeof body.message === 'object') {
      return Object.entries(body.message)
        .map(([field, reasons]) => `${field}: ${([] as unknown[]).concat(reasons as any).join(',')}`)
        .join('; ');
    }
    return body?.data?.account?.message;
  }
}
