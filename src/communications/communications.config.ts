/** Configuração da Comunicação (variáveis de ambiente; nada obrigatório para a API arrancar) */
export interface CommunicationsConfig {
  /** Chave da API do Resend. Sem ela, o envio responde 503 */
  resendApiKey?: string;
  resendApiUrl: string;
  /** Segredo do webhook do Resend (whsec_...). Sem ele, o webhook recusa tudo */
  resendWebhookSecret?: string;
  /** Endereço público da API (ligação de cancelar subscrição nos emails) */
  publicApiUrl: string;
  /** Chave das ligações de cancelar subscrição (assinadas, sem login) */
  unsubscribeSecret: string;
}

export const COMMUNICATIONS_CONFIG = 'COMMUNICATIONS_CONFIG';

export const communicationsConfigFactory = (
  env: NodeJS.ProcessEnv = process.env,
): CommunicationsConfig => ({
  resendApiKey: env.RESEND_API_KEY || undefined,
  resendApiUrl: (env.RESEND_API_URL || 'https://api.resend.com').replace(
    /\/+$/,
    '',
  ),
  resendWebhookSecret: env.RESEND_WEBHOOK_SECRET || undefined,
  publicApiUrl: (
    env.PUBLIC_API_URL ||
    (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
    'https://api.encontrarshopping.com'
  ).replace(/\/+$/, ''),
  unsubscribeSecret:
    env.COMMUNICATIONS_UNSUBSCRIBE_SECRET || env.SESSION_SECRET || 'secret',
});
