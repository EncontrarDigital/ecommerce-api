import { IsEmail, IsIP, IsOptional } from 'class-validator';

export class UnlockLoginDto {
  @IsEmail()
  email: string;

  /** Também limpa as falhas deste IP (opcional) */
  @IsOptional()
  @IsIP()
  ip?: string;
}
