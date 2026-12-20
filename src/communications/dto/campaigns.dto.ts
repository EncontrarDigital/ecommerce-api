import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CampaignAudience,
  CampaignChannel,
  CampaignKind,
  CampaignLink,
  CampaignStatus,
} from '../models/campaign.entity';

export class CampaignDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsEnum(CampaignKind)
  kind?: CampaignKind;

  @IsOptional()
  @IsArray()
  @IsIn(Object.values(CampaignChannel), { each: true })
  channels?: CampaignChannel[];

  /** { type: customers | shops | users | contacts, userIds?, tags? } — validado no serviço */
  @IsOptional()
  @IsObject()
  audience?: CampaignAudience;

  /** { type: none | product | promotion | category | url, id?, url? } — validado no serviço */
  @IsOptional()
  @IsObject()
  link?: CampaignLink;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  pushTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  pushBody?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  pushImageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  emailSubject?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  emailPreheader?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500_000)
  emailHtml?: string | null;
}

export class CreateCampaignDto extends CampaignDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name: string;
}

export class SendCampaignDto {
  /** Vazio = enviar já */
  @IsOptional()
  @IsDateString()
  scheduledAt?: string | null;

  /** Repetir: { freq, time, weekday?, monthday?, until? } — validado no serviço */
  @IsOptional()
  @IsObject()
  recurrence?: Record<string, any> | null;
}

export class AudiencePreviewDto {
  @IsObject()
  audience: CampaignAudience;

  @IsOptional()
  @IsArray()
  @IsIn(Object.values(CampaignChannel), { each: true })
  @ArrayMaxSize(3)
  channels?: CampaignChannel[];
}

export class CampaignListQueryDto {
  @IsOptional()
  @IsEnum(CampaignStatus)
  status?: CampaignStatus;

  @IsOptional()
  @IsString()
  q?: string;

  /** Execuções de uma campanha que se repete */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  parentId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}
