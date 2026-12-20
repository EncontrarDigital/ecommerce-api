import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

/** "true"/"false" vindos de multipart viram booleanos (a conversão implícita trataria "false" como true) */
const toBool = ({ value }: { value: any }) =>
  value === undefined || value === null || value === ''
    ? undefined
    : value === true || value === 'true' || value === '1';

const toTags = ({ value }: { value: any }) =>
  (Array.isArray(value)
    ? value
    : typeof value === 'string'
    ? value.split(/[,|]/)
    : []
  )
    .map((t: any) => String(t).trim().toLowerCase())
    .filter(Boolean);

export class SenderIdentityDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  displayName: string;

  @IsOptional()
  @IsEmail()
  replyTo?: string | null;

  @IsOptional()
  @IsString()
  signatureHtml?: string | null;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @ArrayMaxSize(200)
  allowedUserIds?: number[];

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateSenderIdentityDto {
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  displayName?: string;

  @IsOptional()
  @IsEmail()
  replyTo?: string | null;

  @IsOptional()
  @IsString()
  signatureHtml?: string | null;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @ArrayMaxSize(200)
  allowedUserIds?: number[];

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

/** Envio de email avulso (multipart: campos de texto + ficheiros em "attachments") */
export class SendEmailDto {
  @Type(() => Number)
  @IsInt()
  senderId: number;

  /** Texto com emails separados por vírgula, ou array */
  @Allow()
  to: string | string[];

  @Allow()
  cc?: string | string[];

  @Allow()
  bcc?: string | string[];

  @IsString()
  @IsNotEmpty()
  @MaxLength(400)
  subject: string;

  @IsString()
  @IsNotEmpty()
  html: string;

  /** Junta a assinatura do remetente no fim (por omissão: sim) */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  includeSignature?: boolean;
}

export class ListQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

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

export class ContactsQueryDto extends ListQueryDto {
  @IsOptional()
  @IsString()
  tag?: string;
}

export class ContactDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  company?: string | null;

  @IsOptional()
  @Transform(toTags)
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  notes?: string | null;
}

export class UpdateContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  company?: string | null;

  @IsOptional()
  @Transform(toTags)
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  notes?: string | null;

  /** true = deixa de receber comunicações; false = volta a receber */
  @IsOptional()
  @IsBoolean()
  unsubscribed?: boolean;
}

export class ImportContactsDto {
  /** CSV com cabeçalho: email,name,company,tags (tags separadas por |) */
  @IsString()
  @IsNotEmpty()
  csv: string;

  /** Etiquetas juntas a todos os contactos importados */
  @IsOptional()
  @Transform(toTags)
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}
