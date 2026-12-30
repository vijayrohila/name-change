import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { newAdminSchema, uuidSchema, type NewAdmin } from '@naamsaathi/shared';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { createStaffAccount, StaffAccountExistsError } from './staff-accounts.js';

/**
 * The admin team: list, add (first password shared in person, replaced at the first login) and
 * switch off / on. Nobody can switch themselves off, and there is always at least one active admin
 * (an advisory lock makes two admins switching each other off at once safe). Audited.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async list(me: { id: string }) {
    const rows = await this.prisma.db.user.findMany({
      where: { role: 'ADMIN' },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: { id: true, nameEnc: true, emailEnc: true, status: true, lastLoginAt: true, createdAt: true, passwordChangeRequired: true },
    });
    return rows.map((r) => ({
      id: r.id,
      name: this.crypto.decryptOptional(r.nameEnc, AAD_ROW.userName(r.id)),
      email: this.crypto.decryptOptional(r.emailEnc, AAD_ROW.userEmail(r.id)),
      status: r.status,
      lastLoginAt: r.lastLoginAt,
      createdAt: r.createdAt,
      passwordChangeRequired: r.passwordChangeRequired,
      isYou: r.id === me.id,
    }));
  }

  async create(admin: { id: string }, body: NewAdmin) {
    const actor = await this.prisma.db.user.findUnique({ where: { id: admin.id }, select: { status: true } });
    if (actor?.status !== 'ACTIVE') throw new ForbiddenException({ code: 'ACCOUNT_INACTIVE', message: 'Your account is switched off.' });
    try {
      return await createStaffAccount(this.prisma.db, this.crypto, { role: 'ADMIN', ...body }, { id: admin.id, via: 'admin-panel' });
    } catch (e) {
      if (e instanceof StaffAccountExistsError) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'An account with this email already exists.' });
      throw e;
    }
  }

  async setActive(admin: { id: string }, adminId: string, active: boolean) {
    if (!active && adminId === admin.id) throw new ConflictException({ code: 'CANNOT_DEACTIVATE_SELF', message: 'You cannot switch yourself off. Ask another admin.' });
    return this.prisma.db.$transaction(async (tx) => {
      // one change to the admin team at a time
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('naamsaathi:admin-team'))`;
      // a switched-off admin's access cookie lives on for minutes: it may not change the team
      const actor = await tx.user.findUnique({ where: { id: admin.id }, select: { status: true } });
      if (actor?.status !== 'ACTIVE') throw new ForbiddenException({ code: 'ACCOUNT_INACTIVE', message: 'Your account is switched off.' });
      const user = await tx.user.findFirst({ where: { id: adminId, role: 'ADMIN' }, select: { status: true } });
      if (!user) throw new NotFoundException({ code: 'ADMIN_NOT_FOUND', message: 'Admin not found.' });
      if (!active && user.status === 'ACTIVE') {
        const others = await tx.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', id: { not: adminId } } });
        if (others === 0) throw new ConflictException({ code: 'LAST_ADMIN', message: 'There must always be at least one active admin.' });
      }
      await tx.user.update({ where: { id: adminId }, data: { status: active ? 'ACTIVE' : 'INACTIVE' }, select: { id: true } });
      if (!active) await tx.session.updateMany({ where: { userId: adminId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: active ? 'ADMIN_ACTIVATED' : 'ADMIN_DEACTIVATED', entity: 'user', entityId: adminId }, select: { id: true } });
      return { id: adminId, status: active ? 'ACTIVE' : 'INACTIVE' };
    });
  }
}

const id = { schema: uuidSchema };

@Roles('ADMIN')
@Controller('admin/admins')
export class AdminUsersController {
  constructor(private readonly admins: AdminUsersService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.admins.list(user);
  }

  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post()
  create(@CurrentUser() user: AuthUser, @Body({ schema: newAdminSchema }) body: NewAdmin) {
    return this.admins.create(user, body);
  }

  @Post(':adminId/deactivate')
  @HttpCode(200)
  deactivate(@CurrentUser() user: AuthUser, @Param('adminId', id) adminId: string) {
    return this.admins.setActive(user, adminId, false);
  }

  @Post(':adminId/activate')
  @HttpCode(200)
  activate(@CurrentUser() user: AuthUser, @Param('adminId', id) adminId: string) {
    return this.admins.setActive(user, adminId, true);
  }
}

/** The admin team (admin panel → Admins). */
@Module({ controllers: [AdminUsersController], providers: [AdminUsersService] })
export class AdminUsersModule {}
