import { IsBoolean, IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

export class ShopMarginUpdateDto {
  /** null = volta a usar a margem global */
  @ValidateIf((o) => o.commissionPct !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionPct: number | null;

  /** recalcular o preço dos produtos que a loja já tem */
  @IsOptional()
  @IsBoolean()
  recalculate?: boolean;
}
