import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { superAdminEmails } from './super-admin';

/** IDs das contas super admin (cache de 5 min), para as esconder de listas, registos e presença. */
@Injectable()
export class SuperAdminService {
  private cache: { at: number; ids: number[] } | null = null;
  private static readonly TTL_MS = 5 * 60_000;

  constructor(private readonly db: DataSource) {}

  async ids(): Promise<number[]> {
    if (this.cache && Date.now() - this.cache.at < SuperAdminService.TTL_MS) return this.cache.ids;
    const emails = superAdminEmails();
    let ids: number[] = [];
    if (emails.length) {
      const rows: { id: number }[] = await this.db
        .query(`SELECT id FROM users WHERE LOWER(email) = ANY($1)`, [emails])
        .catch(() => []);
      ids = rows.map((r) => Number(r.id));
    }
    this.cache = { at: Date.now(), ids };
    return ids;
  }

  async isSuperAdminId(id?: number | null): Promise<boolean> {
    return !!id && (await this.ids()).includes(Number(id));
  }
}
