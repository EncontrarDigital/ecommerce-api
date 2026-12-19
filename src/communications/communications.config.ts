/** Configuração da Comunicação (variáveis de ambiente; nada obrigatório para a API arrancar) */
export interface CommunicationsConfig {
  /** Chave da API do Resend. Sem ela, o envio responde 503 */
  resendApiKey?: string;
  resendApiUrl: string;
  /** Segredo do webhook do Resend (whsec_...). Sem ele, o webhook recusa tudo */
  resendWebhookSecret?: string;
  /**
   * Só no staging: domínios para onde se pode enviar (ex.: "encontrarshopping.com").
   * Vazio = sem restrição (produção).
   */
  allowedRecipientDomains: string[];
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
  allowedRecipientDomains: (env.COMMUNICATIONS_ALLOWED_RECIPIENT_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean),
});
