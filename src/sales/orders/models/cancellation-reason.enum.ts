/** Motivos de cancelamento (o admin obriga a escolher um; "other" pede nota) */
export enum CancellationReason {
  NoStock = 'no_stock',
  CustomerUnreachable = 'customer_unreachable',
  CustomerRequest = 'customer_request',
  FakeOrder = 'fake_order',
  PriceError = 'price_error',
  DeliveryArea = 'delivery_area',
  Duplicate = 'duplicate',
  Other = 'other',
  /** Sistema: pagamento online não concluído no prazo */
  OnlineNotPaid = 'online_not_paid',
}
