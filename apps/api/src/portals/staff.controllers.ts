import { Controller, Get } from '@nestjs/common';
import { AllowPendingPasswordChange, CurrentUser, Public, Roles, type AuthUser } from '../auth/decorators.js';
import { AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';

/** The signed-in person's own name, for the panel's top bar (their own data, one row by primary key). */
async function ownName(prisma: PrismaService, crypto: CryptoService, id: string): Promise<string | null> {
  const u = await prisma.db.user.findUnique({ where: { id }, select: { nameEnc: true } });
  return crypto.decryptOptional(u?.nameEnc, AAD_ROW.userName(id));
}

@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  @AllowPendingPasswordChange()
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    return { id: user.id, role: user.role, name: await ownName(this.prisma, this.crypto, user.id), passwordChangeRequired: user.passwordChangeRequired ?? false };
  }
}

@Roles('LAWYER')
@Controller('lawyer')
export class LawyerController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  @AllowPendingPasswordChange()
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const [profile, name] = await Promise.all([
      this.prisma.db.lawyerProfile.findUnique({
        where: { userId: user.id },
        select: { city: true, workTypes: true, payoutPerTaskPaise: true },
      }),
      ownName(this.prisma, this.crypto, user.id),
    ]);
    return { id: user.id, role: user.role, name, passwordChangeRequired: user.passwordChangeRequired ?? false, profile };
  }
}

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async health() {
    await this.prisma.db.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}
