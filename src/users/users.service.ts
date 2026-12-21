import { superAdminEmails } from '../super-admin/super-admin';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, ILike, Not, Repository } from 'typeorm';
import { User } from './models/user.entity';
import { UserUpdateDto } from './dto/user-update.dto';
import { NotFoundError } from '../errors/not-found.error';
import { ConflictError } from '../errors/conflict.error';
import { Role } from './models/role.enum';
// import { endOfWeek, startOfWeek } from 'src/sales/orders/orders.service';


@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly usersRepository: Repository<User>,
  ) {}

  async addUser(
    email: string,
    hashedPassword: string,
    firstName?: string,
    lastName?: string,
    role?: Role
  ): Promise<User> {
    try {
      const user = new User();
      user.email = email.trim().toLowerCase();
      user.password = hashedPassword;
      user.firstName = firstName;
      user.lastName = lastName;
      user.role = role !== undefined ? role : Role.Customer;
      const savedUser = await this.usersRepository.save(user);
      const { password, ...toReturn } = savedUser;
      return toReturn as User;
    } catch (error) {
      throw new ConflictError('user', 'email', email);
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    return await this.usersRepository.findOne({
      where: { email: ILike(email) },
    });
  }
  /** A tabela users tem is_deleted (criada pelo core); em BDs antigas pode não existir */
  private hasIsDeleted?: Promise<boolean>;

  private async usersHaveIsDeleted(): Promise<boolean> {
    if (!this.hasIsDeleted) {
      this.hasIsDeleted = this.usersRepository
        .query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_deleted' LIMIT 1`)
        .then((r: any[]) => r.length > 0)
        .catch(() => false);
    }
    return this.hasIsDeleted;
  }

  /**
   * Utilizadores ativos com este papel: contas apagadas no core (is_deleted) ficam de fora.
   * É a lista de destinatários dos avisos à equipa (emails de nova encomenda, alertas, sino, push),
   * por isso o super admin (modo fantasma) nunca entra.
   */
  async findUsersByRole(role: Role): Promise<Array<User> | null> {
    const qb = this.usersRepository.createQueryBuilder('u').where('u.role = :role', { role });
    if (await this.usersHaveIsDeleted()) qb.andWhere('COALESCE(u.is_deleted, false) = false');
    const hidden = superAdminEmails();
    if (hidden.length) qb.andWhere('NOT (LOWER(u.email) = ANY(:hidden))', { hidden });
    return qb.getMany();
  }

  async findUserByRole(role: Role): Promise<User | null> {
    return await this.usersRepository.findOne({
      where: { role },
    });
  }

  async findUserToLogin(email: string): Promise<User | null> {
    return await this.usersRepository.findOne({
      where: { email: ILike(email) },
      select: {
        password: true,
        firstName: true,
        email: true,
        id: true,
        role: true,
        isBlocked: true,
      },
    });
  }

  async findUserToSession(id: number): Promise<User | null> {
    return await this.usersRepository.findOne({
      where: { id },
      select: { email: true, firstName: true, id: true, role: true, isBlocked: true },
    });
  }

  async findUsersByIds(ids: number[]): Promise<User[]> {
    if (!ids.length) return [];
    return this.usersRepository.find({ where: ids.map(id => ({ id })) });
  }

  async getUsers(roleFilter?: 'customers' | 'sales' | 'exclude-customers'): Promise<User[]> {
  const where: any = {};

  if (roleFilter === 'customers') {
    where.role = Role.Customer;
  } else if (roleFilter === 'sales') {
    where.role = Role.Sales;
  } else if (roleFilter === 'exclude-customers') {
    where.role = Not(Role.Customer);
  }

  return await this.usersRepository.find({
    where,
    order: { id: 'DESC' },
  });
}


  async getUser(id: number): Promise<User> {
    const user = await this.usersRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundError('user', 'id', id.toString());
    }
    return user;
  }

  async updateUser(id: number, update: UserUpdateDto): Promise<User> {
    const user = await this.usersRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundError('user', 'id', id.toString());
    }
    Object.assign(user, update);
    await this.usersRepository.save(user);
    return user;
  }

  /** Bloqueia ou desbloqueia a conta. Devolve o estado anterior (para o registo de operações). */
  async setBlocked(
    id: number,
    blocked: boolean,
    by: number | null,
    reason?: string | null,
  ): Promise<{ user: User; wasBlocked: boolean }> {
    const user = await this.usersRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundError('user', 'id', id.toString());
    }
    const wasBlocked = !!user.isBlocked;
    user.isBlocked = blocked;
    user.blockedReason = blocked ? (reason?.trim().slice(0, 500) || null) : null;
    user.blockedAt = blocked ? new Date() : null;
    user.blockedBy = blocked ? by : null;
    await this.usersRepository.save(user);
    return { user, wasBlocked };
  }

  async deleteUser(id: number): Promise<boolean> {
    const user = await this.usersRepository.findOne({
      where: { id },
    });
    if (!user) {
      throw new NotFoundError('user', 'id', id.toString());
    }
    await this.usersRepository.delete({ id });
    return true;
  }

  async getNewUsersCount(
    period?: 'weekly' | 'monthly' | 'yearly',
  ): Promise<number> {
    const where: any = {};

    if (period) {
      where.registered = this.getDateRange(period);
    }
    return this.usersRepository.count({ where });
  }

  private getDateRange(period: 'weekly' | 'monthly' | 'yearly') {
    const today = new Date();
    if (period === 'weekly') {
      const dayOfWeek = today.getDay();
      const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const startOfWeek = new Date(today);
      startOfWeek.setDate(today.getDate() - diffToMonday);
      startOfWeek.setHours(0, 0, 0, 0);
      const endOfWeek = new Date(startOfWeek);
      endOfWeek.setDate(startOfWeek.getDate() + 6);
      endOfWeek.setHours(23, 59, 59, 999);
      return Between(startOfWeek, endOfWeek);
    }
    if (period === 'monthly') {
      const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      const endOfMonth = new Date(
        today.getFullYear(),
        today.getMonth() + 1,
        0,
      );
      endOfMonth.setHours(23, 59, 59, 999);
      return Between(startOfMonth, endOfMonth);
    }
    if (period === 'yearly') {
      const startOfYear = new Date(today.getFullYear(), 0, 1);
      const endOfYear = new Date(today.getFullYear(), 11, 31);
      endOfYear.setHours(23, 59, 59, 999);
      return Between(startOfYear, endOfYear);
    }
  }
}
