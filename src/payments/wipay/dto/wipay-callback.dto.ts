/** Corpo do callback de pagamento (https://developer.wipay.ao/#confirm-payment) */
export interface WipayCallbackDto {
  id: string;
  amount: string;
  currency: string;
  status: 'accepted' | 'rejected';
  status_reason?: string;
  status_datetime?: string;
  customer?: string;
  reference_id: string;
  processor?: string;
}
