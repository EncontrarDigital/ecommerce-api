import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class UserBlockDto {
  /** true bloqueia, false desbloqueia */
  @IsBoolean()
  blocked: boolean;

  /** Motivo (interno, só o admin vê) */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
