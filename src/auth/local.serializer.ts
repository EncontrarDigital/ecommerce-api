import { Role } from '../users/models/role.enum';
import { PassportSerializer } from '@nestjs/passport';
import { User } from '../users/models/user.entity';
import { UsersService } from '../users/users.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class LocalSerializer extends PassportSerializer {
  constructor(private readonly usersService: UsersService) {
    super();
  }

  serializeUser(user: User, done: CallableFunction) {
    done(null, user.id.toString(10));
  }

  async deserializeUser(id: string, done: CallableFunction) {
    const user = await this.usersService.findUserToSession(parseInt(id, 10));
    // Conta apagada ou desativada: a sessão deixa de valer (o utilizador fica sem login).
    if (!user || user.role === Role.Disabled || user.isBlocked) {
      return done(null, false);
    }
    done(null, user);
  }
}
