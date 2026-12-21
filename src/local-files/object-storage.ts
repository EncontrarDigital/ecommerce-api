import { createHash, createHmac } from 'crypto';

/**
 * Cliente mínimo para armazenamento compatível com S3 (Backblaze B2, Cloudflare R2, AWS).
 * Assinatura AWS SigV4 feita aqui para não depender do SDK da AWS.
 *
 * Variáveis:
 *   S3_ENDPOINT           ex.: https://s3.eu-central-003.backblazeb2.com
 *   S3_REGION             ex.: eu-central-003
 *   S3_BUCKET             ex.: encontrar-media-prod
 *   S3_ACCESS_KEY_ID      keyID da B2
 *   S3_SECRET_ACCESS_KEY  applicationKey da B2
 */
export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function s3ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): S3Config | null {
  const endpoint = (env.S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = (env.S3_BUCKET || '').trim();
  const accessKeyId = (env.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.S3_SECRET_ACCESS_KEY || '').trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint: /^https?:\/\//i.test(endpoint) ? endpoint : `https://${endpoint}`,
    region: (env.S3_REGION || 'us-east-1').trim(),
    bucket,
    accessKeyId,
    secretAccessKey,
  };
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();

function rfc3986(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/** Chave do objeto → caminho codificado uma única vez, como a S3 espera */
export function encodeKey(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => rfc3986(s))
    .join('/');
}

/** Headers assinados (SigV4) para um pedido. Exportado para testes. */
export function signS3(
  cfg: Pick<S3Config, 'region' | 'accessKeyId' | 'secretAccessKey'>,
  method: string,
  url: URL,
  headersIn: Record<string, string>,
  payloadHash: string,
  now = new Date(),
): Record<string, string> {
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${cfg.region}/s3/aws4_request`;

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(headersIn)) headers[k.toLowerCase()] = String(v).trim();
  headers['host'] = url.host;
  headers['x-amz-content-sha256'] = payloadHash;
  headers['x-amz-date'] = amzDate;
  const names = Object.keys(headers).sort();

  const query = [...url.searchParams.entries()]
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonical = [
    method,
    url.pathname,
    query,
    names.map((n) => `${n}:${headers[n]}`).join('\n') + '\n',
    names.join(';'),
    payloadHash,
  ].join('\n');

  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  let key = hmac('AWS4' + cfg.secretAccessKey, day);
  key = hmac(key, cfg.region);
  key = hmac(key, 's3');
  key = hmac(key, 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');

  const out = { ...headers };
  delete out['host'];
  out['authorization'] =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, ` +
    `SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return out;
}

export class S3Error extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export class ObjectStorage {
  constructor(private readonly cfg: S3Config) {}

  private url(key: string, query = ''): URL {
    return new URL(`${this.cfg.endpoint}/${this.cfg.bucket}/${encodeKey(key)}${query}`);
  }

  private async send(method: string, url: URL, body?: Buffer, headers: Record<string, string> = {}) {
    const payloadHash = sha256(body ?? '');
    const signed = signS3(this.cfg, method, url, headers, payloadHash);
    return fetch(url, { method, headers: signed, body: body as any });
  }

  async put(key: string, body: Buffer, contentType: string, cacheControl = 'public, max-age=31536000, immutable') {
    const res = await this.send('PUT', this.url(key), body, {
      'content-type': contentType,
      'cache-control': cacheControl,
    });
    if (!res.ok) {
      throw new S3Error(`S3 PUT ${key} → ${res.status} ${await safeText(res)}`, res.status);
    }
  }

  /** Conteúdo do objeto, ou null se não existir */
  async get(key: string): Promise<Blob | null> {
    const res = await this.send('GET', this.url(key));
    if (res.status === 404) return null;
    if (!res.ok) throw new S3Error(`S3 GET ${key} → ${res.status} ${await safeText(res)}`, res.status);
    return res.blob();
  }

  async delete(key: string): Promise<void> {
    const res = await this.send('DELETE', this.url(key));
    if (!res.ok && res.status !== 404) {
      throw new S3Error(`S3 DELETE ${key} → ${res.status} ${await safeText(res)}`, res.status);
    }
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '';
  }
}
