import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { pageQuerySchema, updateProfileSchema, type PageQuery, type UpdateProfile } from '@naamsaathi/shared';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { afterCursor, decodeCursor, encodeCursor } from './cursor.js';

@Roles('CUSTOMER')
@Controller('customer')
export class CustomerController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const row = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { nameEnc: true, mobileEnc: true, emailEnc: true, language: true, createdAt: true },
    });
    return {
      id: user.id,
      name: this.crypto.decryptOptional(row.nameEnc, AAD.userName),
      mobile: this.crypto.decryptOptional(row.mobileEnc, AAD.userMobile),
      email: this.crypto.decryptOptional(row.emailEnc, AAD.userEmail),
      language: row.language,
      memberSince: row.createdAt,
    };
  }

  /** Name, email (both encrypted) and language. */
  @Patch('me')
  async updateMe(@CurrentUser() user: AuthUser, @Body({ schema: updateProfileSchema }) body: UpdateProfile) {
    await this.prisma.db.user.update({
      where: { id: user.id },
      data: {
        ...(body.name !== undefined && { nameEnc: this.crypto.encryptString(body.name, AAD.userName) }),
        ...(body.email !== undefined && { emailEnc: this.crypto.encryptString(body.email, AAD.userEmail) }),
        ...(body.language !== undefined && { language: body.language }),
      },
      select: { id: true },
    });
    return this.me(user);
  }

  /**
   * "My orders", newest first. Keyset pagination on (created_at, id) uses the index
   * orders(customer_id, created_at DESC); the ownership filter is part of the query itself.
   */
  @Get('orders')
  async orders(@CurrentUser() user: AuthUser, @Query({ schema: pageQuerySchema }) q: PageQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.order.findMany({
      where: {
        customerId: user.id,
        ...(after && afterCursor(after, 'desc')),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      select: {
        id: true,
        caseNumber: true,
        serviceId: true,
        state: true,
        stageKey: true,
        stageIndex: true,
        totalPaise: true,
        paidPaise: true,
        createdAt: true,
        service: { select: { nameEn: true, nameHi: true } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((o) => ({
        id: o.id,
        caseNo: `NS-${o.caseNumber}`,
        service: { id: o.serviceId, nameEn: o.service.nameEn, nameHi: o.service.nameHi },
        state: o.state,
        stageKey: o.stageKey,
        stageIndex: o.stageIndex,
        totalPaise: o.totalPaise,
        paidPaise: o.paidPaise,
        createdAt: o.createdAt,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }
}
