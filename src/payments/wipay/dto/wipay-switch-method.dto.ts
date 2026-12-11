import { IsEmail, IsInt, IsOptional, IsUUID, Min } from 'class-validator';
import { Type } from 'class-transformer';

/** Passar a encomenda para pagamento na entrega: token do pagamento OU id da encomenda + email */
export class WipaySwitchMethodDto {
  @IsOptional()
  @IsUUID()
  token?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orderId?: number;

  @IsOptional()
  @IsEmail()
  contactEmail?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  methodId: number;
}
