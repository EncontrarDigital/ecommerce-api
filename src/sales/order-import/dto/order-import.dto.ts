import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

/** Uma linha da folha "Pedidos" do template (um produto de uma encomenda), já lida pelo Admin */
export class OrderImportRowDto {
  /** Número da linha no Excel (para mostrar os erros no sítio certo) */
  @IsInt()
  @Min(1)
  row: number;

  @IsOptional() @IsString() ref?: string;
  @IsOptional() @IsString() channel?: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() email?: string;
  /** "#81 · Samba › Zamba 2" (lista do template) ou só o id */
  @IsOptional() @IsString() zone?: string;
  @IsOptional() @IsString() address?: string;
  /** "#121 · Sal fino Pequeno" (lista do template) ou só o id */
  @IsOptional() @IsString() product?: string;
  @IsOptional() @IsString() quantity?: string;
  @IsOptional() @IsString() payment?: string;
  /** normal | agendada */
  @IsOptional() @IsString() delivery?: string;
  /** AAAA-MM-DD */
  @IsOptional() @IsString() date?: string;
  /** HH:MM */
  @IsOptional() @IsString() time?: string;
  @IsOptional() @IsString() notes?: string;
}

export class OrderImportRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => OrderImportRowDto)
  rows: OrderImportRowDto[];
}
