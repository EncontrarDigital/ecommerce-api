import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isEmail } from 'class-validator';
import { Repository } from 'typeorm';
import { parseCsv } from './csv';
import {
  ContactDto,
  ContactsQueryDto,
  UpdateContactDto,
} from './dto/communications.dto';
import { MarketingContact } from './models/marketing-contact.entity';

export interface ImportResult {
  created: number;
  updated: number;
  skipped: { line: number; reason: string }[];
}

const MAX_IMPORT_ROWS = 5000;

const cleanTags = (tags?: string[]) => [
  ...new Set((tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean)),
];

/** Contactos fora do ecossistema (investidores, imprensa, parceiros) */
@Injectable()
export class ContactsService {
  constructor(
    @InjectRepository(MarketingContact)
    private readonly repo: Repository<MarketingContact>,
  ) {}

  async list(query: ContactsQueryDto) {
    const limit = Math.min(query.limit || 50, 200);
    const page = query.page || 1;
    const qb = this.repo
      .createQueryBuilder('c')
      .orderBy('c.created', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (query.q?.trim()) {
      qb.andWhere(
        '(c.email ILIKE :q OR c.name ILIKE :q OR c.company ILIKE :q)',
        { q: `%${query.q.trim()}%` },
      );
    }
    if (query.tag?.trim()) {
      qb.andWhere(':tag = ANY(c.tags)', {
        tag: query.tag.trim().toLowerCase(),
      });
    }
    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit };
  }

  async tags(): Promise<string[]> {
    const rows: { tag: string }[] = await this.repo.query(
      'SELECT DISTINCT unnest(tags) AS tag FROM marketing_contacts ORDER BY tag',
    );
    return rows.map((r) => r.tag);
  }

  async create(dto: ContactDto, source = 'manual'): Promise<MarketingContact> {
    const email = dto.email.trim().toLowerCase();
    if (await this.repo.findOne({ where: { email } })) {
      throw new ConflictException(['contact already exists']);
    }
    return this.repo.save(
      this.repo.create({
        email,
        name: dto.name?.trim() || null,
        company: dto.company?.trim() || null,
        tags: cleanTags(dto.tags),
        notes: dto.notes || null,
        source,
      }),
    );
  }

  async update(id: number, dto: UpdateContactDto): Promise<MarketingContact> {
    const contact = await this.get(id);
    if (dto.name !== undefined) contact.name = dto.name?.trim() || null;
    if (dto.company !== undefined)
      contact.company = dto.company?.trim() || null;
    if (dto.tags !== undefined) contact.tags = cleanTags(dto.tags);
    if (dto.notes !== undefined) contact.notes = dto.notes || null;
    if (dto.unsubscribed !== undefined)
      contact.unsubscribedAt = dto.unsubscribed
        ? contact.unsubscribedAt || new Date()
        : null;
    return this.repo.save(contact);
  }

  async remove(id: number): Promise<void> {
    await this.get(id);
    await this.repo.delete({ id });
  }

  async get(id: number): Promise<MarketingContact> {
    const contact = await this.repo.findOne({ where: { id } });
    if (!contact) throw new NotFoundException(['contact not found']);
    return contact;
  }

  /** Marca como sem comunicações (ex.: queixa de spam vinda do Resend) */
  async markUnsubscribed(email: string): Promise<void> {
    await this.repo
      .createQueryBuilder()
      .update()
      .set({ unsubscribedAt: () => 'now()' })
      .where('email = :email AND "unsubscribedAt" IS NULL', {
        email: email.toLowerCase(),
      })
      .execute();
  }

  /**
   * Importa um CSV com cabeçalho (email obrigatório; name, company, tags opcionais; tags separadas por |).
   * Contactos que já existem: preenche o que vier e junta as etiquetas, sem apagar nada.
   */
  async import(csv: string, extraTags: string[] = []): Promise<ImportResult> {
    const rows = parseCsv(csv);
    const result: ImportResult = { created: 0, updated: 0, skipped: [] };
    if (!rows.length) return result;
    const header = rows[0].map((h) => h.toLowerCase());
    const col = (names: string[]) => header.findIndex((h) => names.includes(h));
    const iEmail = col(['email', 'e-mail', 'mail']);
    if (iEmail < 0) {
      result.skipped.push({ line: 1, reason: 'missing email column' });
      return result;
    }
    const iName = col(['name', 'nome']);
    const iCompany = col(['company', 'empresa']);
    const iTags = col(['tags', 'etiquetas']);
    const body = rows.slice(1, MAX_IMPORT_ROWS + 1);
    if (rows.length - 1 > MAX_IMPORT_ROWS) {
      result.skipped.push({
        line: MAX_IMPORT_ROWS + 2,
        reason: `only the first ${MAX_IMPORT_ROWS} rows are imported`,
      });
    }
    const seen = new Set<string>();
    for (const [n, row] of body.entries()) {
      const line = n + 2;
      const email = (row[iEmail] || '').trim().toLowerCase();
      if (!isEmail(email)) {
        result.skipped.push({ line, reason: 'invalid email' });
        continue;
      }
      if (seen.has(email)) {
        result.skipped.push({ line, reason: 'duplicate in file' });
        continue;
      }
      seen.add(email);
      const name = iName >= 0 ? row[iName]?.trim() : '';
      const company = iCompany >= 0 ? row[iCompany]?.trim() : '';
      const tags = cleanTags([
        ...(iTags >= 0 ? (row[iTags] || '').split('|') : []),
        ...extraTags,
      ]);
      const existing = await this.repo.findOne({ where: { email } });
      if (existing) {
        if (name) existing.name = name;
        if (company) existing.company = company;
        existing.tags = cleanTags([...existing.tags, ...tags]);
        await this.repo.save(existing);
        result.updated++;
      } else {
        await this.repo.save(
          this.repo.create({
            email,
            name: name || null,
            company: company || null,
            tags,
            source: 'import',
          }),
        );
        result.created++;
      }
    }
    return result;
  }
}
