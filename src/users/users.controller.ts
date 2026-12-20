import {
  ParseIntPipe,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { CustomersOverviewService } from './customers-overview.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from './models/role.enum';
import { User } from './models/user.entity';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { UserUpdateDto } from './dto/user-update.dto';
import { UserBlockDto } from './dto/user-block.dto';
import { BadRequestException } from '@nestjs/common';
import { ReqUser } from '../auth/decorators/user.decorator';
import { isSuperAdmin, isSuperAdminEmail } from '../super-admin/super-admin';
import { NotFoundException as HiddenUser } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

@ApiTags('users')
@Controller('users')
@ApiUnauthorizedResponse({ description: 'User is not logged in' })
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly customersOverview: CustomersOverviewService,
  ) {}

  @Get('me')
  @UseGuards(SessionAuthGuard)
  @ApiOkResponse({
    type: User,
    description: 'Currently logged in user',
  })
  async getCurrentUser(@ReqUser() user: User): Promise<User> {
    const me = await this.usersService.getUser(user.id);
    // só o próprio super admin recebe esta marca; para os outros o campo nem existe
    return isSuperAdmin(me) ? ({ ...me, superAdmin: true } as User) : me;
  }

  /** O super admin é invisível para os outros: abrir, editar ou apagar a conta responde como se não existisse. */
  private async assertVisible(id: number, viewer?: User): Promise<void> {
    if (isSuperAdmin(viewer)) return;
    const target = await this.usersService.getUser(Number(id)).catch(() => null);
    if (target && isSuperAdminEmail(target.email)) throw new HiddenUser(['user not found']);
  }

  /** Admin e manager: todos os clientes com contagem de encomendas, total gasto e contactos. */
  @Get('customers/overview')
  @Roles(Role.Admin, Role.Manager)
  @ApiOkResponse({ description: 'Customers with order stats' })
  @ApiForbiddenResponse({ description: 'User is not admin or manager' })
  getCustomersOverview() {
    return this.customersOverview.list();
  }

  /** Admin: equipa com loja associada e último login. */
  @Get('team/overview')
  @Roles(Role.Admin)
  @ApiOkResponse({ description: 'Team members with shop and last login' })
  @ApiForbiddenResponse({ description: 'User is not admin' })
  getTeamOverview(@ReqUser() viewer?: User) {
    return this.customersOverview.team(isSuperAdmin(viewer));
  }

  /** Admin: ficha do cliente (encomendas, moradas, telefones, avaliações, desejos, carrinho, dispositivos). */
  @Get('/:id/overview')
  @Roles(Role.Admin, Role.Manager)
  @ApiOkResponse({ description: 'Customer overview' })
  @ApiForbiddenResponse({ description: 'User is not admin or manager' })
  @ApiNotFoundResponse({ description: 'User not found' })
  async getCustomerOverview(@Param('id', ParseIntPipe) id: number, @ReqUser() viewer?: User) {
    await this.assertVisible(id, viewer);
    return this.customersOverview.detail(id);
  }

  @Get()
  @ApiOkResponse({
    type: [User],
    description: 'List of all users',
  })
  // @ApiForbiddenResponse({ description: 'User is not admin' })
    async getUsers(@Query('role') role: 'customers' | 'sales' | 'exclude-customers', @ReqUser() viewer?: User): Promise<User[]> {
      const users = await this.usersService.getUsers(role);
      return isSuperAdmin(viewer) ? users : users.filter((u) => !isSuperAdminEmail(u.email));
    }

  @Roles(Role.Admin)
  @Get('/:id')
  @ApiOkResponse({
    type: User,
    description: 'User with given id',
  })
  // @ApiForbiddenResponse({ description: 'User is not admin' })
  async getUser(@Param('id') id: number, @ReqUser() viewer?: User): Promise<User> {
    await this.assertVisible(id, viewer);
    return await this.usersService.getUser(id);
  }

  @Roles(Role.Admin)
  @Patch('/:id')
  @ApiOkResponse({
    type: User,
    description: 'User successfully updated',
  })
  // @ApiForbiddenResponse({ description: 'User is not admin' })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiBadRequestResponse({ description: 'Invalid update data' })
  async updateUser(
    @Param('id') id: number,
    @Body() update: UserUpdateDto,
    @ReqUser() viewer?: User,
  ): Promise<User> {
    await this.assertVisible(id, viewer);
    return await this.usersService.updateUser(id, update);
  }

  /** Bloquear / desbloquear a conta: não entra no site, nas apps nem no admin, e as sessões abertas caem. */
  @Roles(Role.Admin)
  @Patch('/:id/block')
  @ApiOkResponse({ type: User, description: 'Estado de bloqueio atualizado' })
  @ApiNotFoundResponse({ description: 'User not found' })
  async setBlocked(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UserBlockDto,
    @ReqUser() viewer?: User,
  ): Promise<User> {
    await this.assertVisible(id, viewer);
    if (body.blocked && viewer && viewer.id === id) {
      throw new BadRequestException(['Não pode bloquear a sua própria conta']);
    }
    const { user } = await this.usersService.setBlocked(id, body.blocked, viewer?.id ?? null, body.reason);
    return user;
  }

  @Roles(Role.Admin)
  @Delete('/:id')
  @ApiOkResponse({
    description: 'User successfully deleted',
  })
  // @ApiForbiddenResponse({ description: 'User is not admin' })
  @ApiNotFoundResponse({ description: 'User not found' })
  async deleteUser(@Param('id') id: number, @ReqUser() viewer?: User): Promise<void> {
    await this.assertVisible(id, viewer);
    await this.usersService.deleteUser(id);
  }
}
