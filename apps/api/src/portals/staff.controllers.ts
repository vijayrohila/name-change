import { Controller, Get } from '@nestjs/common';
import { CurrentUser, Public, Roles, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../core/prisma.service.js';

@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return { id: user.id, role: user.role };
  }
}

@Roles('LAWYER')
@Controller('lawyer')
export class LawyerController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const profile = await this.prisma.db.lawyerProfile.findUnique({
      where: { userId: user.id },
      select: { city: true, workTypes: true, payoutPerTaskPaise: true },
    });
    return { id: user.id, role: user.role, profile };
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
