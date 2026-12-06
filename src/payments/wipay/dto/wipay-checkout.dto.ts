import { IsEmail, IsInt, IsNotEmpty, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class WipayCheckoutDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orderId: number;

  /** Email usado na encomenda: impede iniciar pagamentos de encomendas alheias */
  @IsEmail()
  @IsNotEmpty()
  contactEmail: string;
}
