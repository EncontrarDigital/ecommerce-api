import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { CashoutKind, CashoutStatus } from '../../models/wipay-cashout.entity';

export class CashoutFilterDto {
  @IsOptional()
  @IsIn(Object.values(CashoutKind))
  kind?: CashoutKind;

  @IsOptional()
  @IsIn(Object.values(CashoutStatus))
  status?: CashoutStatus;

  /** referência, número da encomenda ou beneficiário */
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

export class CreateWithdrawalDto {
  /** Valor em AOA, ex.: "15000.00" */
  @IsString()
  amount: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class CreateRefundDto {
  @Type(() => Number)
  @IsInt()
  paymentTransactionId: number;

  @IsString()
  amount: string;

  @IsString()
  @MaxLength(40)
  iban: string;

  @IsString()
  @MaxLength(120)
  beneficiaryName: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ResolveCashoutDto {
  @IsIn([CashoutStatus.Accepted, CashoutStatus.Rejected, CashoutStatus.Failed])
  status: CashoutStatus;

  @IsString()
  @MaxLength(1000)
  note: string;
}
