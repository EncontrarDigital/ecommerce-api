import { isSuperAdmin, isSuperAdminEmail, superAdminEmails } from './super-admin';
import { SuperAdminGuard } from './super-admin.guard';
import { NotFoundException } from '@nestjs/common';

const env = { SUPER_ADMIN_EMAILS: ' Boss@Example.com , outro@x.ao ' } as any;
const ctx = (user: any) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;

describe('super admin', () => {
  it('lê a lista de emails sem diferenças de maiúsculas e espaços', () => {
    expect(superAdminEmails(env)).toEqual(['boss@example.com', 'outro@x.ao']);
    expect(isSuperAdminEmail('BOSS@example.com', env)).toBe(true);
    expect(isSuperAdminEmail('admin@example.com', env)).toBe(false);
  });

  it('só conta se o papel for admin', () => {
    expect(isSuperAdmin({ email: 'boss@example.com', role: 'admin' }, env)).toBe(true);
    expect(isSuperAdmin({ email: 'boss@example.com', role: 'manager' }, env)).toBe(false);
    expect(isSuperAdmin(null, env)).toBe(false);
  });

  it('guard: outros recebem 404', () => {
    const prev = process.env.SUPER_ADMIN_EMAILS;
    process.env.SUPER_ADMIN_EMAILS = 'boss@example.com';
    const g = new SuperAdminGuard();
    expect(g.canActivate(ctx({ email: 'boss@example.com', role: 'admin' }))).toBe(true);
    expect(() => g.canActivate(ctx({ email: 'admin@example.com', role: 'admin' }))).toThrow(NotFoundException);
    expect(() => g.canActivate(ctx(undefined))).toThrow(NotFoundException);
    process.env.SUPER_ADMIN_EMAILS = prev;
  });
});
