import { ConfigService } from '@nestjs/config';

export interface WipayConfig {
  enabled: boolean;
  apiUrl: string;
  clientId?: string;
  clientSecret?: string;
  /** URL pública (https) do webhook: <api>/webhooks/wipay */
  callbackUrl?: string;
  /** Página do website para onde o cliente volta (sucesso ou falha) */
  returnUrl?: string;
  /** Nome do método de pagamento (tabela payment_methods) que usa a WiPay */
  paymentMethodName: string;
  /** Tempo que a encomenda fica à espera de pagamento antes de ser cancelada */
  paymentWindowMinutes: number;
  /** Prazo quando a tentativa ficou sem resposta da WiPay (ex.: referência por pagar no ATM) */
  unansweredWindowMinutes: number;
  /** Tempo sem callback ao fim do qual uma tentativa é dada como expirada */
  attemptTtlMinutes: number;
  currency: string;
  /** URL pública (https) do callback dos levantamentos; por omissão <callbackUrl>/cashouts */
  cashoutCallbackUrl?: string;
  /** IBAN da empresa: único destino dos levantamentos do tipo "empresa" */
  companyIban?: string;
  companyAccountName?: string;
  /** Limite diário de levantamentos da WiPay (AOA), dia de Luanda */
  cashoutDailyLimit: number;
}

export const WIPAY_CONFIG = 'WIPAY_CONFIG';

export const wipayConfigFactory = (config: ConfigService): WipayConfig => ({
  enabled: config.get<string>('wipay.enabled') === 'true',
  apiUrl: (config.get<string>('wipay.apiUrl') || 'https://api.wipay.ao').replace(/\/+$/, ''),
  clientId: config.get<string>('wipay.clientId'),
  clientSecret: config.get<string>('wipay.clientSecret'),
  callbackUrl: config.get<string>('wipay.callbackUrl'),
  returnUrl: config.get<string>('wipay.returnUrl'),
  paymentMethodName: (config.get<string>('wipay.paymentMethodName') || 'wipay').toLowerCase(),
  paymentWindowMinutes: Number(config.get('wipay.paymentWindowMinutes') || 30),
  unansweredWindowMinutes: Number(config.get('wipay.unansweredWindowMinutes') || 120),
  attemptTtlMinutes: Number(config.get('wipay.attemptTtlMinutes') || 15),
  currency: 'aoa',
  cashoutCallbackUrl:
    config.get<string>('wipay.cashoutCallbackUrl') ||
    (config.get<string>('wipay.callbackUrl') ? `${config.get<string>('wipay.callbackUrl')!.replace(/\/+$/, '')}/cashouts` : undefined),
  companyIban: config.get<string>('wipay.companyIban') || undefined,
  companyAccountName: config.get<string>('wipay.companyAccountName') || undefined,
  cashoutDailyLimit: Number(config.get('wipay.cashoutDailyLimit') || 4_000_000),
});

/** Método de pagamento online (WiPay)? Usado onde não há injeção da config (ex.: OrdersService) */
export function isOnlinePaymentMethod(methodName?: string | null): boolean {
  const configured = (process.env.WIPAY_PAYMENT_METHOD_NAME || 'wipay').toLowerCase();
  return (methodName || '').toLowerCase() === configured;
}
