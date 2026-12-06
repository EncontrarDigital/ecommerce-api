import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PaymentTransactionStatus } from '../../models/payment-transaction.entity';

export class PaymentTransactionFilterDto {
  @IsOptional()
  @IsIn(Object.values(PaymentTransactionStatus))
  status?: PaymentTransactionStatus;

  @IsOptional()
  @Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value))
  @IsBoolean()
  needsReview?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  orderId?: number;

  /** referência, número da encomenda ou nome do cliente */
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  perPage?: number;
}

export class ResolveReviewDto {
  @IsString()
  note: string;
}
