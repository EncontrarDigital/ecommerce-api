import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  SenderIdentityDto,
  UpdateSenderIdentityDto,
} from './dto/communications.dto';
import { SenderIdentity } from './models/sender-identity.entity';

/** Remetentes: endereços do domínio verificado no Resend e quem os pode usar */
@Injectable()
export class SendersService {
  constructor(
    @InjectRepository(SenderIdentity)
    private readonly repo: Repository<SenderIdentity>,
  ) {}

  list(): Promise<SenderIdentity[]> {
    return this.repo.find({ order: { email: 'ASC' } });
  }

  /** Remetentes ativos que este utilizador pode usar */
  async listForUser(userId: number): Promise<SenderIdentity[]> {
    return this.repo
      .createQueryBuilder('s')
      .where('s.active = true')
      .andWhere(':userId = ANY(s."allowedUserIds")', { userId })
      .orderBy('s.email', 'ASC')
      .getMany();
  }

  async create(dto: SenderIdentityDto): Promise<SenderIdentity> {
    const email = dto.email.trim().toLowerCase();
    if (await this.repo.findOne({ where: { email } })) {
      throw new ConflictException(['sender already exists']);
    }
    return this.repo.save(
      this.repo.create({
        email,
        displayName: dto.displayName.trim(),
        replyTo: dto.replyTo?.trim().toLowerCase() || null,
        signatureHtml: dto.signatureHtml || null,
        allowedUserIds: [...new Set(dto.allowedUserIds || [])],
        active: dto.active ?? true,
      }),
    );
  }

  async update(
    id: number,
    dto: UpdateSenderIdentityDto,
  ): Promise<SenderIdentity> {
    const sender = await this.get(id);
    if (dto.email !== undefined) {
      // O histórico guarda o endereço de cada envio, por isso pode mudar
      const email = dto.email.trim().toLowerCase();
      const other = await this.repo.findOne({ where: { email } });
      if (other && other.id !== sender.id) {
        throw new ConflictException(['sender already exists']);
      }
      sender.email = email;
    }
    if (dto.displayName !== undefined)
      sender.displayName = dto.displayName.trim();
    if (dto.replyTo !== undefined)
      sender.replyTo = dto.replyTo?.trim().toLowerCase() || null;
    if (dto.signatureHtml !== undefined)
      sender.signatureHtml = dto.signatureHtml || null;
    if (dto.allowedUserIds !== undefined)
      sender.allowedUserIds = [...new Set(dto.allowedUserIds)];
    if (dto.active !== undefined) sender.active = dto.active;
    return this.repo.save(sender);
  }

  async remove(id: number): Promise<void> {
    await this.get(id);
    await this.repo.delete({ id });
  }

  async get(id: number): Promise<SenderIdentity> {
    const sender = await this.repo.findOne({ where: { id } });
    if (!sender) throw new NotFoundException(['sender not found']);
    return sender;
  }

  /** O remetente existe, está ativo e este utilizador pode usá-lo */
  async getUsable(id: number, userId: number): Promise<SenderIdentity> {
    const sender = await this.get(id);
    if (!sender.active || !sender.allowedUserIds.includes(userId)) {
      throw new ForbiddenException(['sender not allowed for this user']);
    }
    return sender;
  }
}
