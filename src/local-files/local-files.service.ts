import { Injectable } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { mediaUrl } from './media-url';
import { ObjectStorage, s3ConfigFromEnv } from './object-storage';
import { FileDTO } from './upload.dto';
import sharp from 'sharp';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class LocalFilesService {
  private supabase: SupabaseClient;
  /** Armazenamento novo (Backblaze B2 / S3). Sem variáveis S3_* fica tudo na Supabase. */
  private readonly s3: ObjectStorage | null;
  private logThrottle: Map<string, number> = new Map();
  private readonly LOG_THROTTLE_MS = 5000; // Log same error max once per 5 seconds

  constructor(private settingsService: SettingsService, private readonly configService: ConfigService) {
    this.supabase = createClient(
      this.configService.get<string>('supabase.url')!,
      this.configService.get<string>('supabase.key')!,
      { auth: { persistSession: false } }
    );
    const s3 = s3ConfigFromEnv();
    this.s3 = s3 ? new ObjectStorage(s3) : null;
  }

  /** Grava no armazenamento ativo (S3 se configurado, senão Supabase) */
  private async putObject(path: string, body: Buffer, contentType: string, cacheControl: string, upsert: boolean) {
    if (this.s3) {
      await this.s3.put(path, body, contentType);
      await this.warmMediaCache(path, body, contentType);
      return;
    }
    const { error } = await this.supabase.storage
      .from(this.getBucket())
      .upload(path, body, { contentType, cacheControl, upsert });
    if (error) throw new Error(error.message);
  }

  /**
   * Grava também no KV do Worker de media a foto acabada de enviar para a B2, para ela aparecer logo
   * sem gastar leituras da B2 (plano grátis: 2500/dia). Sem MEDIA_WRITE_TOKEN não faz nada; se falhar,
   * a foto continua na B2 e o Worker lê-a de lá na primeira visualização.
   */
  private async warmMediaCache(path: string, body: Buffer, contentType: string) {
    const token = process.env.MEDIA_WRITE_TOKEN?.trim();
    const url = token && process.env.MEDIA_PUBLIC_BASE_URL?.trim() ? mediaUrl(path) : null;
    if (!url) return;
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': contentType },
        body,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) console.warn(`[media] KV ${res.status} para ${path}`);
    } catch (e: any) {
      console.warn(`[media] KV falhou para ${path}: ${e?.message}`);
    }
  }

  private getBucket() {
    return process.env.SUPABASE_BUCKET ?? 'uploads';
  }

  private shouldLog(key: string): boolean {
    const now = Date.now();
    const lastLog = this.logThrottle.get(key);
    
    if (!lastLog || now - lastLog > this.LOG_THROTTLE_MS) {
      this.logThrottle.set(key, now);
      return true;
    }
    
    return false;
  }

  /** Enquanto o armazenamento recusar por quota/bloqueio, não insistir (evita 3 s de espera por imagem). */
  private storageBlockedUntil = 0;

  private isStorageBlocked(error: any): boolean {
    const status = Number(error?.status ?? error?.statusCode ?? error?.originalError?.status);
    const msg = String(error?.message ?? '').toLowerCase();
    return status === 402 || (status === 403 && msg.includes("quota")) || /quota|restrict|exceed/.test(msg);
  }

  async getPhoto(path: string): Promise<Blob | null> {
    // Ler pelo domínio público (Cloudflare: cache + cópia permanente). Ir direto ao B2 a cada
    // visualização esgota o limite diário de leituras do plano.
    if (process.env.MEDIA_PUBLIC_BASE_URL?.trim()) {
      try {
        const res = await fetch(mediaUrl(path)!, { signal: AbortSignal.timeout(10_000) });
        if (res.ok) return await res.blob();
        if (res.status === 404) return null;
        if (this.shouldLog('media-get-error')) console.warn(`Imagem ${path}: ${res.status} no domínio de media`);
      } catch (err) {
        if (this.shouldLog('media-get-error')) {
          console.warn(`Imagem ${path}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    if (this.s3) {
      try {
        const blob = await this.s3.get(path);
        if (blob) return blob;
      } catch (err) {
        if (this.shouldLog('s3-get-error')) {
          console.warn(`Falha ao ler do S3 (${path}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      // Ficheiros antigos ainda podem estar só na Supabase
    }
    if (Date.now() < this.storageBlockedUntil) return null;
    const maxRetries = 3;
    let lastError: any;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const { data, error } = await this.supabase.storage
          .from(this.getBucket())
          .download(path);

        if (error) {
          lastError = error;

          // Don't retry on 404 - file doesn't exist (silent return, no log)
          if (error.message?.toLowerCase().includes('not found') || 
              error.message?.toLowerCase().includes('404')) {
            return null; // Silent return for 404
          }

          if (this.isStorageBlocked(error)) {
            this.storageBlockedUntil = Date.now() + 60_000;
            if (this.shouldLog('storage-blocked')) {
              console.warn(`Armazenamento bloqueado (${error.message}); imagens de substituição durante 60 s`);
            }
            return null;
          }
          
          // Only log non-404 errors if throttle allows
          if (this.shouldLog(`download-error-${path}`)) {
            console.warn(
              `Failed to download file: ${path} (attempt ${attempt}/${maxRetries}): ${error.message}`
            );
          }

          // Wait before retry (exponential backoff)
          if (attempt < maxRetries) {
            await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
            continue;
          }
        }

        if (!data) {
          if (this.shouldLog(`no-data-${path}`)) {
            console.error(`No data returned for file: ${path}`);
          }
          return null;
        }

        return data;
      } catch (err) {
        lastError = err;
        
        // Only log exceptions if throttle allows
        if (this.shouldLog(`exception-${path}`)) {
          console.error(
            `Exception downloading file: ${path} (attempt ${attempt}/${maxRetries}): ${err instanceof Error ? err.message : String(err)}`
          );
        }

        if (attempt < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
        }
      }
    }

    // Final error log (only if not 404)
    const is404 = lastError?.message?.toLowerCase().includes('not found') || 
                  lastError?.message?.toLowerCase().includes('404');
    
    if (!is404) {
      console.error(
        `Failed to download file after ${maxRetries} attempts: ${path}`,
        lastError instanceof Error ? lastError.message : String(lastError)
      );
    }
    
    return null;
  }

  async savePhoto(file: FileDTO): Promise<{ path: string; mimeType: string }> {
    const extension = 'jpg';
    const safeName = file.originalname.replace(/\.[^/.]+$/, '').replace(/\s+/g, '-');
    const filePath = `uploads/${Date.now()}-${safeName}.${extension}`;

    // Convert to high-quality JPEG
    const jpegBuffer = await sharp(file.buffer)
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 100, mozjpeg: true })
      .rotate() // auto-rotate based on EXIF
      .toBuffer();

    try {
      await this.putObject(filePath, jpegBuffer, 'image/jpeg', '3600', true);
    } catch (error) {
      throw new Error(`Upload failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    return { path: filePath, mimeType: 'image/jpeg' };
  }

  /** URL pública de um ficheiro do bucket (o bucket de uploads é público) */
  publicUrl(path?: string | null): string | null {
    return mediaUrl(path);
  }

  /**
   * Imagem de catálogo/app numa pasta do bucket (convenção dos scripts: <pasta>/<timestamp>-<nome>.<ext>).
   * PNG/WebP/SVG/GIF → PNG (mantém transparência), resto → JPEG; lado maior até maxSize px.
   */
  async uploadImage(
    file: FileDTO,
    folder: 'categories' | 'splash' | 'campaigns',
    name: string,
    maxSize = 1024,
    format: 'auto' | 'jpeg' = 'auto',
  ): Promise<string> {
    // Emails: sempre JPEG (fica muito mais leve que PNG para flyers)
    const transparent = format === 'auto' && /png|webp|svg|gif/i.test(file.mimetype);
    const image = sharp(file.buffer).rotate().resize(maxSize, maxSize, { fit: 'inside', withoutEnlargement: true });
    const buffer = transparent
      ? await image.png({ compressionLevel: 9 }).toBuffer()
      : await image.flatten({ background: '#ffffff' }).jpeg({ quality: format === 'jpeg' ? 84 : 90, mozjpeg: true }).toBuffer();
    const extension = transparent ? 'png' : 'jpeg';
    const safeName =
      (name || 'imagem')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'imagem';
    const path = `${folder}/${Date.now()}-${safeName}.${extension}`;

    try {
      await this.putObject(path, buffer, transparent ? 'image/png' : 'image/jpeg', '86400', false);
    } catch (error) {
      throw new Error(`Upload failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return path;
  }

  async createPhotoThumbnail(file: FileDTO): Promise<string> {
    const extension = 'jpg'; // Sempre jpg para a thumbnail
    const safeName = file.originalname.replace(/\.[^/.]+$/, '').replace(/\s+/g, '-');
    const thumbnailPath = `uploads/${Date.now()}-${safeName}-thumbnail.${extension}`;

    const size = Math.abs(
      parseInt(await this.settingsService.getSettingValueByName('Thumbnail size'))
    );

    // Gerar a thumbnail com Sharp diretamente da memória
    const thumbnailBuffer = await sharp(file.buffer)
      .resize(size, size, {
        fit: 'contain',
        background: '#ffffff',
      })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();

    try {
      await this.putObject(thumbnailPath, thumbnailBuffer, 'image/jpeg', '3600', true);
    } catch (error) {
      throw new Error(`Thumbnail upload failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    return thumbnailPath;
  }


  async createPhotoPlaceholder(file: FileDTO): Promise<string> {
    try {
      // Support both AdonisJS File object and plain object
      const originalName = file.originalname || 'photo';
      let extension = originalName.split('.').pop() || 'png';
      const filePath = `originals/${Date.now()}-${originalName.replace(/\.[^/.]+$/, '')}.${extension}`;

      // Download from Supabase (if exists)
      const { data, error } = await this.supabase.storage
        .from(this.getBucket())
        .download(filePath);

      if (error || !data) {
        // If file doesn't exist in Supabase, use the provided buffer
        const buffer = file.buffer;
        return `data:image/png;base64,${buffer.toString('base64')}`;
      }

      // Convert blob to buffer if needed
      const buffer = Buffer.from(await data.arrayBuffer());
      return `data:image/png;base64,${buffer.toString('base64')}`;
    } catch (error) {
      console.error('Error creating placeholder:', error);
      // Fallback: use file buffer directly
      const buffer = file.buffer;
      return `data:image/png;base64,${buffer.toString('base64')}`;
    }
  }

  /**
   * Delete a file from Supabase storage
   * @param path - File path in storage
   * @returns Promise<boolean> - True if deleted successfully
   */
  async deletePhoto(path: string): Promise<boolean> {
    if (!path) return false;

    let s3Deleted = false;
    if (this.s3) {
      try {
        await this.s3.delete(path);
        s3Deleted = true;
      } catch (error) {
        console.error(`Failed to delete file from S3: ${path}`, error instanceof Error ? error.message : error);
      }
    }

    try {
      const { error } = await this.supabase.storage
        .from(this.getBucket())
        .remove([path]);

      if (error) {
        if (!s3Deleted) console.error(`Failed to delete file: ${path}`, error.message);
        return s3Deleted;
      }

      console.log(`Successfully deleted file: ${path}`);
      return true;
    } catch (error) {
      console.error(`Error deleting file: ${path}`, error);
      return false;
    }
  }

  /**
   * Delete multiple files from Supabase storage
   * @param paths - Array of file paths
   * @returns Promise<number> - Number of files deleted successfully
   */
  async deletePhotos(paths: string[]): Promise<number> {
    if (!paths || paths.length === 0) return 0;

    const validPaths = paths.filter(p => p && p.trim() !== '');
    if (validPaths.length === 0) return 0;

    if (this.s3) {
      for (const p of validPaths) {
        await this.s3.delete(p).catch((error) =>
          console.error(`Failed to delete file from S3: ${p}`, error instanceof Error ? error.message : error),
        );
      }
    }

    try {
      const { error } = await this.supabase.storage
        .from(this.getBucket())
        .remove(validPaths);

      if (error) {
        console.error('Failed to delete files:', error.message);
        return 0;
      }

      console.log(`Successfully deleted ${validPaths.length} files`);
      return validPaths.length;
    } catch (error) {
      console.error('Error deleting files:', error);
      return 0;
    }
  }

}
