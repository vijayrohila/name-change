import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@naamsaathi/db';
import type { BankDetails, ChangePassword, LawyerListQuery, NewLawyer } from '@naamsaathi/shared';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { decodeCursor, encodeCursor } from '../portals/cursor.js';
import { createStaffAccount, StaffAccountExistsError } from '../users/staff-accounts.js';

const OPEN_TASK = ['NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED'] as const;

/** Lawyers are added and managed by the admin only (docs/FLOW.md 2a). */
@Injectable()
export class LawyersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async create(admin: { id: string }, body: NewLawyer) {
    try {
      const { id } = await createStaffAccount(
        this.prisma.db,
        this.crypto,
        { role: 'LAWYER', email: body.email, name: body.name, password: body.password },
        { id: admin.id, via: 'admin-panel' },
        async (tx, userId) => {
          await tx.lawyerProfile.create({
            data: {
              userId,
              city: body.city,
              barCouncilNo: body.barCouncilNo,
              notaryRegNo: body.notaryRegNo ?? null,
              workTypes: body.workTypes,
              payoutPerTaskPaise: body.payoutPerTaskPaise,
              bankDetailsEnc: body.bank ? this.crypto.encryptJson(body.bank, AAD.lawyerBank) : null,
              verifiedById: admin.id,
            },
            select: { userId: true },
          });
        },
      );
      return { id };
    } catch (e) {
      if (e instanceof StaffAccountExistsError) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'An account with this email already exists.' });
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({ code: 'LAWYER_EXISTS', message: 'A lawyer with this Bar Council or notary number already exists.' });
      }
      throw e;
    }
  }

  /** For the "send case" picker: filter by work type (GIN index on work_types) and city. Newest first. */
  async list(q: LawyerListQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.lawyerProfile.findMany({
      where: {
        ...(q.workType && { workTypes: { has: q.workType } }),
        ...(q.city && { city: { equals: q.city, mode: 'insensitive' } }),
        ...(after && { createdAt: { lte: after.createdAt }, OR: [{ createdAt: { lt: after.createdAt } }, { userId: { lt: after.id } }] }),
      },
      orderBy: [{ createdAt: 'desc' }, { userId: 'desc' }],
      take: q.limit + 1,
      select: {
        userId: true,
        city: true,
        workTypes: true,
        payoutPerTaskPaise: true,
        createdAt: true,
        user: { select: { nameEnc: true, status: true } },
        // open workload in the same query (no N+1)
        _count: { select: { tasks: { where: { status: { in: [...OPEN_TASK] } } } } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((l) => ({
        id: l.userId,
        name: this.crypto.decryptOptional(l.user.nameEnc, AAD.userName),
        status: l.user.status,
        city: l.city,
        workTypes: l.workTypes,
        payoutPerTaskPaise: l.payoutPerTaskPaise,
        openTasks: l._count.tasks,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.userId) : null,
    };
  }

  /** One lawyer with bank details, for paying them. Viewing bank details is audited. */
  async detail(admin: { id: string }, lawyerId: string) {
    const l = await this.prisma.db.lawyerProfile.findUnique({
      where: { userId: lawyerId },
      select: {
        city: true,
        barCouncilNo: true,
        notaryRegNo: true,
        workTypes: true,
        payoutPerTaskPaise: true,
        bankDetailsEnc: true,
        user: { select: { nameEnc: true, emailEnc: true, status: true } },
      },
    });
    if (!l) throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'Lawyer not found.' });
    if (l.bankDetailsEnc) {
      await this.prisma.db.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'LAWYER_BANK_VIEWED', entity: 'user', entityId: lawyerId }, select: { id: true } });
    }
    return {
      id: lawyerId,
      name: this.crypto.decryptOptional(l.user.nameEnc, AAD.userName),
      email: this.crypto.decryptOptional(l.user.emailEnc, AAD.userEmail),
      status: l.user.status,
      city: l.city,
      barCouncilNo: l.barCouncilNo,
      notaryRegNo: l.notaryRegNo,
      workTypes: l.workTypes,
      payoutPerTaskPaise: l.payoutPerTaskPaise,
      bank: l.bankDetailsEnc ? this.crypto.decryptJson<BankDetails>(l.bankDetailsEnc, AAD.lawyerBank) : null,
    };
  }

  /** Switching a lawyer off also ends their sessions (an access cookie lasts at most 15 minutes). */
  async setActive(admin: { id: string }, lawyerId: string, active: boolean) {
    const db = this.prisma.db;
    const user = await db.user.findFirst({ where: { id: lawyerId, role: 'LAWYER' }, select: { id: true } });
    if (!user) throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'Lawyer not found.' });
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: lawyerId }, data: { status: active ? 'ACTIVE' : 'INACTIVE' }, select: { id: true } });
      if (!active) await tx.session.updateMany({ where: { userId: lawyerId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: active ? 'LAWYER_ACTIVATED' : 'LAWYER_DEACTIVATED', entity: 'user', entityId: lawyerId }, select: { id: true } });
    });
    return { id: lawyerId, status: active ? 'ACTIVE' : 'INACTIVE' };
  }

  /** Any staff member changes their own password; every other session is signed out. */
  async changePassword(user: { id: string; role: 'ADMIN' | 'LAWYER'; sessionId: string }, body: ChangePassword) {
    const db = this.prisma.db;
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    if (!(await verifyPassword(row.passwordHash, body.currentPassword))) {
      throw new UnauthorizedException({ code: 'WRONG_PASSWORD', message: 'The current password is not correct.' });
    }
    if (body.newPassword.length > 128) throw new BadRequestException();
    const passwordHash = await hashPassword(body.newPassword);
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, failedLogins: 0 }, select: { id: true } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: user.sessionId } }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: user.id, actorRole: user.role, action: 'PASSWORD_CHANGED', entity: 'user', entityId: user.id }, select: { id: true } });
    });
    return { changed: true };
  }
}
