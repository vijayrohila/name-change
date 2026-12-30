import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@naamsaathi/db';
import type { BankDetails, LawyerListQuery, NewLawyer, UpdateLawyer } from '@naamsaathi/shared';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { hashPassword } from '../auth/password.js';
import { NotificationService } from '../messaging/notification.service.js';
import { decodeCursor, encodeCursor } from '../portals/cursor.js';
import { createStaffAccount, StaffAccountExistsError } from '../users/staff-accounts.js';

const OPEN_TASK = ['NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED'] as const;

/** Lawyers are added and managed by the admin only (docs/FLOW.md 2a). */
@Injectable()
export class LawyersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationService,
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
              bankDetailsEnc: body.bank ? this.crypto.encryptJson(body.bank, AAD_ROW.lawyerBank(userId)) : null,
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

  /**
   * The admin edits a lawyer's profile. Name, email and bank details stay encrypted (bound to the
   * row); a new email gets a new blind index and must be free. The audit row names the fields that
   * changed, never their values (the payout rate, not personal data, is kept as old → new).
   * Tasks already sent keep the rate they were sent at.
   */
  async update(admin: { id: string }, lawyerId: string, body: UpdateLawyer) {
    const db = this.prisma.db;
    const cur = await db.lawyerProfile.findUnique({
      where: { userId: lawyerId },
      select: {
        city: true,
        barCouncilNo: true,
        notaryRegNo: true,
        workTypes: true,
        payoutPerTaskPaise: true,
        bankDetailsEnc: true,
        user: { select: { role: true, nameEnc: true, emailEnc: true } },
      },
    });
    if (!cur || cur.user.role !== 'LAWYER') throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'Lawyer not found.' });

    const was = {
      name: this.crypto.decryptOptional(cur.user.nameEnc, AAD_ROW.userName(lawyerId)),
      email: this.crypto.decryptOptional(cur.user.emailEnc, AAD_ROW.userEmail(lawyerId)),
      bank: cur.bankDetailsEnc ? this.crypto.decryptJson<BankDetails>(cur.bankDetailsEnc, AAD_ROW.lawyerBank(lawyerId)) : null,
    };
    const changed: string[] = [];
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    if (body.name !== was.name) changed.push('name');
    if (body.email !== was.email) changed.push('email');
    if (body.city !== cur.city) changed.push('city');
    if (body.barCouncilNo !== cur.barCouncilNo) changed.push('barCouncilNo');
    if ((body.notaryRegNo ?? null) !== cur.notaryRegNo) changed.push('notaryRegNo');
    if (!same([...body.workTypes].sort(), [...cur.workTypes].sort())) changed.push('workTypes');
    if (body.payoutPerTaskPaise !== cur.payoutPerTaskPaise) changed.push('payoutPerTaskPaise');
    if (!same(body.bank, was.bank)) changed.push('bank');
    if (!changed.length) return { id: lawyerId, changed: false };

    const emailBidx = changed.includes('email') ? this.crypto.blindIndex('email', body.email) : null;
    if (emailBidx) {
      const taken = await db.user.findUnique({ where: { emailBidx }, select: { id: true } });
      if (taken && taken.id !== lawyerId) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'An account with this email already exists.' });
    }
    try {
      await db.$transaction(async (tx) => {
        if (changed.includes('name') || emailBidx) {
          await tx.user.update({
            where: { id: lawyerId },
            data: {
              ...(changed.includes('name') && { nameEnc: this.crypto.encryptString(body.name, AAD_ROW.userName(lawyerId)) }),
              ...(emailBidx && { emailEnc: this.crypto.encryptString(body.email, AAD_ROW.userEmail(lawyerId)), emailBidx }),
            },
            select: { id: true },
          });
        }
        await tx.lawyerProfile.update({
          where: { userId: lawyerId },
          data: {
            city: body.city,
            barCouncilNo: body.barCouncilNo,
            notaryRegNo: body.notaryRegNo ?? null,
            workTypes: body.workTypes,
            payoutPerTaskPaise: body.payoutPerTaskPaise,
            ...(changed.includes('bank') && { bankDetailsEnc: body.bank ? this.crypto.encryptJson(body.bank, AAD_ROW.lawyerBank(lawyerId)) : null }),
          },
          select: { userId: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: admin.id,
            actorRole: 'ADMIN',
            action: 'LAWYER_UPDATED',
            entity: 'user',
            entityId: lawyerId,
            metadata: {
              fields: changed,
              ...(changed.includes('payoutPerTaskPaise') && { payoutPerTaskPaise: [cur.payoutPerTaskPaise, body.payoutPerTaskPaise] }),
            },
          },
          select: { id: true },
        });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const target = String(e.meta?.['target'] ?? '');
        if (target.includes('email')) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'An account with this email already exists.' });
        throw new ConflictException({ code: 'LAWYER_EXISTS', message: 'A lawyer with this Bar Council or notary number already exists.' });
      }
      throw e;
    }
    return { id: lawyerId, changed: true, fields: changed };
  }

  /** For the "send case" picker: filter by work type (GIN index on work_types) and city. Newest first. */
  /** Lawyers per account status: one GROUP BY on users (role, status). */
  async counts() {
    const rows = await this.prisma.db.user.groupBy({ by: ['status'], where: { role: 'LAWYER' }, _count: { _all: true } });
    const n = (s: string) => rows.find((r) => r.status === s)?._count._all ?? 0;
    return { ACTIVE: n('ACTIVE'), INACTIVE: n('INACTIVE') + n('LOCKED') };
  }

  async list(q: LawyerListQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.lawyerProfile.findMany({
      where: {
        ...(q.workType && { workTypes: { has: q.workType } }),
        ...(q.city && { city: { equals: q.city, mode: 'insensitive' } }),
        ...(q.status && { user: { status: q.status === 'ACTIVE' ? 'ACTIVE' : { in: ['INACTIVE', 'LOCKED'] } } }),
        ...(after && { createdAt: { lte: after.createdAt }, OR: [{ createdAt: { lt: after.createdAt } }, { userId: { lt: after.id } }] }),
      },
      orderBy: [{ createdAt: 'desc' }, { userId: 'desc' }],
      take: q.limit + 1,
      select: {
        userId: true,
        city: true,
        barCouncilNo: true,
        notaryRegNo: true,
        workTypes: true,
        payoutPerTaskPaise: true,
        createdAt: true,
        user: { select: { nameEnc: true, emailEnc: true, status: true } },
        // open workload in the same query (no N+1)
        _count: { select: { tasks: { where: { status: { in: [...OPEN_TASK] } } } } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((l) => ({
        id: l.userId,
        name: this.crypto.decryptOptional(l.user.nameEnc, AAD_ROW.userName(l.userId)),
        // the lawyer's work login (staff, not a customer): the admin needs it to reach them
        email: this.crypto.decryptOptional(l.user.emailEnc, AAD_ROW.userEmail(l.userId)),
        status: l.user.status,
        city: l.city,
        barCouncilNo: l.barCouncilNo,
        notaryRegNo: l.notaryRegNo,
        workTypes: l.workTypes,
        payoutPerTaskPaise: l.payoutPerTaskPaise,
        openTasks: l._count.tasks,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.userId) : null,
    };
  }

  async summary(lawyerId: string) {
    const u = await this.prisma.db.user.findFirst({ where: { id: lawyerId, role: 'LAWYER' }, select: { nameEnc: true, emailEnc: true, status: true } });
    if (!u) throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'Lawyer not found.' });
    return {
      id: lawyerId,
      name: this.crypto.decryptOptional(u.nameEnc, AAD_ROW.userName(lawyerId)),
      email: this.crypto.decryptOptional(u.emailEnc, AAD_ROW.userEmail(lawyerId)),
      status: u.status,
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
      name: this.crypto.decryptOptional(l.user.nameEnc, AAD_ROW.userName(lawyerId)),
      email: this.crypto.decryptOptional(l.user.emailEnc, AAD_ROW.userEmail(lawyerId)),
      status: l.user.status,
      city: l.city,
      barCouncilNo: l.barCouncilNo,
      notaryRegNo: l.notaryRegNo,
      workTypes: l.workTypes,
      payoutPerTaskPaise: l.payoutPerTaskPaise,
      bank: l.bankDetailsEnc ? this.crypto.decryptJson<BankDetails>(l.bankDetailsEnc, AAD_ROW.lawyerBank(lawyerId)) : null,
    };
  }

  /** Switching a lawyer off also ends their sessions (an access cookie lasts at most 15 minutes). */
  /**
   * The admin resets a lawyer's password to a temporary one (shared in person, never sent):
   * the lawyer must set their own at the next login, every session ends now, failed-login
   * counts for their email are cleared, and the lawyer gets an email saying it happened.
   */
  async resetPassword(admin: { id: string }, lawyerId: string, password: string) {
    const db = this.prisma.db;
    const user = await db.user.findFirst({ where: { id: lawyerId, role: 'LAWYER' }, select: { id: true, emailBidx: true } });
    if (!user) throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'Lawyer not found.' });
    const passwordHash = await hashPassword(password);
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: lawyerId }, data: { passwordHash, passwordChangeRequired: true }, select: { id: true } });
      await tx.session.updateMany({ where: { userId: lawyerId, revokedAt: null }, data: { revokedAt: new Date() } });
      if (user.emailBidx) await tx.staffLoginFailure.deleteMany({ where: { emailBidx: user.emailBidx } });
      await tx.auditLog.create({
        data: { actorId: admin.id, actorRole: 'ADMIN', action: 'LAWYER_PASSWORD_RESET', entity: 'user', entityId: lawyerId },
        select: { id: true },
      });
    });
    await this.notifications.accountUpdate(lawyerId, 'PASSWORD_RESET');
    return { id: lawyerId, passwordChangeRequired: true };
  }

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
}
