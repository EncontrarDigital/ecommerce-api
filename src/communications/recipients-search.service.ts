import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { MarketingContact } from './models/marketing-contact.entity';

export interface RecipientSuggestion {
  email: string;
  name: string | null;
  kind: 'contact' | 'customer' | 'shop' | 'team';
  /** Para escolher destinatários de uma campanha */
  userId?: number;
}

/** Sugestões para os campos Para/Cc/Bcc: contactos externos e utilizadores */
@Injectable()
export class RecipientsSearchService {
  constructor(
    @InjectRepository(MarketingContact)
    private readonly contacts: Repository<MarketingContact>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async search(q: string): Promise<RecipientSuggestion[]> {
    const term = (q || '').trim();
    if (term.length < 2) return [];
    const like = `%${term}%`;
    const [contacts, users] = await Promise.all([
      this.contacts
        .createQueryBuilder('c')
        .where(
          '(c.email ILIKE :like OR c.name ILIKE :like OR c.company ILIKE :like)',
          { like },
        )
        .andWhere('c."unsubscribedAt" IS NULL')
        .orderBy('c.name', 'ASC')
        .take(10)
        .getMany(),
      this.users
        .createQueryBuilder('u')
        .where(
          `(u.email ILIKE :like OR u."firstName" ILIKE :like OR u."lastName" ILIKE :like OR CONCAT(u."firstName", ' ', u."lastName") ILIKE :like)`,
          { like },
        )
        .andWhere('u.role <> :disabled', { disabled: Role.Disabled })
        .orderBy('u.email', 'ASC')
        .take(10)
        .getMany(),
    ]);
    const kindOf = (role: Role): RecipientSuggestion['kind'] =>
      role === Role.Customer
        ? 'customer'
        : role === Role.Shoper
        ? 'shop'
        : 'team';
    const out: RecipientSuggestion[] = [
      ...contacts.map((c) => ({
        email: c.email,
        name: c.name || c.company || null,
        kind: 'contact' as const,
      })),
      ...users.map((u) => ({
        email: u.email.toLowerCase(),
        name:
          [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || null,
        kind: kindOf(u.role),
        userId: u.id,
      })),
    ];
    const seen = new Set<string>();
    return out
      .filter((r) => (seen.has(r.email) ? false : (seen.add(r.email), true)))
      .slice(0, 15);
  }
}
