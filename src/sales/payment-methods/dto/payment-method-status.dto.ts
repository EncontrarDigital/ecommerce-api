import { IsBoolean, IsOptional } from 'class-validator';

/** Ligar/desligar um método por canal (admin) */
export class PaymentMethodStatusDto {
  @IsOptional()
  @IsBoolean()
  enabledWeb?: boolean;

  @IsOptional()
  @IsBoolean()
  enabledApp?: boolean;
}
