import { IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

/** multipart/form-data envia tudo como texto: 'false' não pode virar true (conversão implícita do ValidationPipe) */
const toBool = ({ obj, key }: { obj: any; key: string }) => {
  const v = obj[key];
  if (v === undefined || v === null || v === '') return undefined;
  return v === true || v === 'true' || v === '1' || v === 1 || v === 'on';
};
const toInt = ({ obj, key }: { obj: any; key: string }) => {
  const v = obj[key];
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : v;
};

export class SplashScreenCreateDto {
  @ApiProperty({ description: 'Título do splash screen' })
  @IsString()
  title: string;

  @ApiProperty({ description: 'Descrição do splash screen', required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({ description: 'Ordem de exibição', default: 0 })
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @IsOptional()
  order?: number;

  @ApiProperty({ description: 'Duração em milissegundos', default: 3000 })
  @Transform(toInt)
  @IsInt()
  @Min(1000)
  @IsOptional()
  duration?: number;

  @ApiProperty({ description: 'Se está ativo', default: true })
  @Transform(toBool)
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
