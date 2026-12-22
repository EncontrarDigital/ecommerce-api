import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReqUser } from '../auth/decorators/user.decorator';
import { Role } from '../users/models/role.enum';
import { User } from '../users/models/user.entity';
import { PermissionsService } from './permissions.service';

const BASE_ROLES = ['admin', 'manager', 'sales', 'shoper', 'customer', 'disabled'];
const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);

/** Perfis e permissões (página "Perfis e permissões" do admin) */
@ApiTags('permissions')
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly perms: PermissionsService, private readonly db: DataSource) {}

  /** Permissões efetivas de quem está autenticado (o admin usa para menus e botões) */
  @Get('/me')
  async me(@ReqUser() user?: User) {
    if (!user) throw new UnauthorizedException(['unauthorized']);
    return { mode: this.perms.mode, permissions: await this.perms.effective(user) };
  }

  @Roles(Role.Admin)
  @Get('/catalog')
  catalog() {
    return this.perms.fullCatalog();
  }

  @Roles(Role.Admin)
  @Get('/profiles')
  async profiles() {
    const rows = await this.db.query(
      `SELECT p.id, p.key, p.name, p.base_role AS "baseRole", p.builtin,
              COALESCE((SELECT json_agg(pp.permission) FROM profile_permissions pp WHERE pp.profile_id = p.id), '[]') AS permissions,
              (SELECT count(*)::int FROM users u WHERE NOT u.is_deleted AND (u.profile_id = p.id OR (u.profile_id IS NULL AND p.builtin AND u.role::text = p.key))) AS users
         FROM profiles p ORDER BY p.builtin DESC, p.id`,
    );
    return rows;
  }

  @Roles(Role.Admin)
  @Post('/profiles')
  async createProfile(@Body() body: { name: string; baseRole: string; copyFrom?: number }) {
    const name = String(body?.name || '').trim();
    if (!name) throw new BadRequestException(['Indica o nome do perfil']);
    if (!BASE_ROLES.includes(body.baseRole)) throw new BadRequestException(['Perfil de base inválido']);
    let key = slug(name) || 'perfil';
    const taken = await this.db.query(`SELECT 1 FROM profiles WHERE key = $1`, [key]);
    if (taken.length) key = `${key}-${Date.now().toString(36)}`;
    const [row] = await this.db.query(
      `INSERT INTO profiles (key, name, base_role, builtin) VALUES ($1,$2,$3,false) RETURNING id`,
      [key, name, body.baseRole],
    );
    const source = body.copyFrom ?? (await this.db.query(`SELECT id FROM profiles WHERE key = $1`, [body.baseRole]))[0]?.id;
    if (source) {
      await this.db.query(
        `INSERT INTO profile_permissions (profile_id, permission) SELECT $1, permission FROM profile_permissions WHERE profile_id = $2`,
        [row.id, source],
      );
    }
    this.perms.invalidate();
    return { id: Number(row.id), key };
  }

  @Roles(Role.Admin)
  @Patch('/profiles/:id')
  async renameProfile(@Param('id', ParseIntPipe) id: number, @Body() body: { name: string }) {
    const name = String(body?.name || '').trim();
    if (!name) throw new BadRequestException(['Indica o nome do perfil']);
    await this.db.query(`UPDATE profiles SET name = $2 WHERE id = $1`, [id, name]);
    return { ok: true };
  }

  @Roles(Role.Admin)
  @Delete('/profiles/:id')
  async deleteProfile(@Param('id', ParseIntPipe) id: number) {
    const [p] = await this.db.query(`SELECT builtin FROM profiles WHERE id = $1`, [id]);
    if (!p) throw new NotFoundException(['Perfil não encontrado']);
    if (p.builtin) throw new BadRequestException(['Os perfis de base não se apagam']);
    // quem tinha este perfil volta ao perfil de base (o role não mudou)
    await this.db.query(`UPDATE users SET profile_id = NULL WHERE profile_id = $1`, [id]);
    await this.db.query(`DELETE FROM profiles WHERE id = $1`, [id]);
    this.perms.invalidate();
    return { ok: true };
  }

  @Roles(Role.Admin)
  @Put('/profiles/:id/permissions')
  async setProfilePermissions(@Param('id', ParseIntPipe) id: number, @Body() body: { permissions: string[] }) {
    const valid = new Set((await this.perms.fullCatalog()).map((c) => c.key));
    const list = [...new Set((body?.permissions || []).filter((p) => valid.has(p)))];
    await this.db.transaction(async (m) => {
      await m.query(`DELETE FROM profile_permissions WHERE profile_id = $1`, [id]);
      for (const p of list) await m.query(`INSERT INTO profile_permissions (profile_id, permission) VALUES ($1,$2)`, [id, p]);
    });
    this.perms.invalidate();
    return { ok: true, count: list.length };
  }

  @Roles(Role.Admin)
  @Get('/users/:id')
  async userPermissions(@Param('id', ParseIntPipe) id: number) {
    const [u] = await this.db.query(`SELECT id, role::text AS role, profile_id FROM users WHERE id = $1`, [id]);
    if (!u) throw new NotFoundException(['Utilizador não encontrado']);
    const overrides = await this.db.query(`SELECT permission, allowed FROM user_permission_overrides WHERE user_id = $1`, [id]);
    return {
      profileId: u.profile_id == null ? null : Number(u.profile_id),
      role: u.role,
      overrides,
      effective: await this.perms.effective({ id, role: u.role }),
    };
  }

  /** Muda o perfil (o role passa a ser o de base do perfil) e grava as exceções por utilizador */
  @Roles(Role.Admin)
  @Put('/users/:id')
  async setUserPermissions(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { profileId?: number | null; overrides?: { permission: string; allowed: boolean }[] },
  ) {
    const valid = new Set((await this.perms.fullCatalog()).map((c) => c.key));
    await this.db.transaction(async (m) => {
      if (body.profileId !== undefined) {
        if (body.profileId === null) {
          await m.query(`UPDATE users SET profile_id = NULL WHERE id = $1`, [id]);
        } else {
          const [p] = await m.query(`SELECT id, key, base_role, builtin FROM profiles WHERE id = $1`, [body.profileId]);
          if (!p) throw new NotFoundException(['Perfil não encontrado']);
          await m.query(`UPDATE users SET profile_id = $2, role = $3 WHERE id = $1`, [id, p.builtin ? null : p.id, p.base_role]);
        }
      }
      if (body.overrides) {
        await m.query(`DELETE FROM user_permission_overrides WHERE user_id = $1`, [id]);
        for (const o of body.overrides) {
          if (!valid.has(o.permission)) continue;
          await m.query(`INSERT INTO user_permission_overrides (user_id, permission, allowed) VALUES ($1,$2,$3)`, [id, o.permission, !!o.allowed]);
        }
      }
    });
    this.perms.invalidate();
    return this.userPermissions(id);
  }

  /** Modo sombra: onde a decisão nova seria diferente da antiga (deve estar vazio antes de ligar) */
  @Roles(Role.Admin)
  @Get('/shadow-report')
  shadowReport() {
    return {
      mode: this.perms.mode,
      divergences: [...this.perms.divergences.entries()].map(([k, v]) => {
        const [role, permission] = k.split('|');
        return { role, permission, ...v };
      }),
    };
  }
}
