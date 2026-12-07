/** status_reason dos callbacks de pagamento (https://developer.wipay.ao/#status-codes) */
const PAYMENT_STATUS_REASONS: Record<string, string> = {
  '2000': 'Pagamento confirmado.',
  '3000': 'Conta inválida ou desactivada.',
  '3001': 'Saldo insuficiente.',
  '3002': 'Pagamento rejeitado no telemóvel.',
  '3003': 'O tempo para confirmar o pagamento terminou.',
  '3004': 'Confirmação inválida.',
  '3005': 'PIN inválido.',
  '3006': 'Valor abaixo do limite mínimo.',
  '4000': 'Erro no processador de pagamentos.',
  '4003': 'Processador de pagamentos indisponível.',
  '4004': 'A transacção expirou.',
  '9000': 'Erro desconhecido.',
};

export function describeStatusReason(code?: string | null): string {
  return (code && PAYMENT_STATUS_REASONS[code]) || 'O pagamento não foi concluído.';
}
