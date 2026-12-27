import { Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, Patch } from '@nestjs/common';
import { SERVICE_ID_RX, updatePlanSchema, updateServiceSchema, type UpdatePlan, type UpdateService } from '@naamsaathi/shared';
import { z } from 'zod';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../core/prisma.service.js';
import { CatalogueService } from './catalogue.service.js';

const serviceId = { schema: z.string().regex(SERVICE_ID_RX) };
const planCode = { schema: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/) };

/** Field-by-field differences, for the audit log: { pricePaise: [399900, 449900] }. */
function changes<T extends Record<string, unknown>>(before: T, after: Partial<T>): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const [k, v] of Object.entries(after)) if (v !== undefined && JSON.stringify(before[k]) !== JSON.stringify(v)) out[k] = [before[k], v];
  return out;
}

/**
 * The admin edits names, prices, GST rate, order and on/off of services and plans (the workflow
 * itself stays in the code). New prices apply to new orders; an order keeps the price it was
 * placed at. Every change is audited with its before/after values and empties the catalogue cache.
 */
@Injectable()
export class CatalogueAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogue: CatalogueService,
  ) {}

  list() {
    return this.prisma.db.service.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        group: true,
        nameEn: true,
        nameHi: true,
        descriptionEn: true,
        descriptionHi: true,
        basePricePaise: true,
        gstBps: true,
        isActive: true,
        sortOrder: true,
        updatedAt: true,
        plans: { orderBy: { sortOrder: 'asc' }, select: { code: true, nameEn: true, nameHi: true, pricePaise: true, timeline: true, isActive: true, sortOrder: true } },
      },
    });
  }

  async updateService(admin: { id: string }, id: string, body: UpdateService) {
    const db = this.prisma.db;
    const result = await db.$transaction(async (tx) => {
      // row lock: two admins saving at once apply one after the other
      const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "services" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND', message: 'Service not found.' });
      const before = await tx.service.findUniqueOrThrow({
        where: { id },
        select: { nameEn: true, nameHi: true, descriptionEn: true, descriptionHi: true, basePricePaise: true, gstBps: true, isActive: true, sortOrder: true, plans: { where: { isActive: true }, select: { code: true } } },
      });
      if (body.isActive === true && before.plans.length === 0 && (await tx.servicePlan.count({ where: { serviceId: id } })) > 0) {
        throw new ConflictException({ code: 'NO_ACTIVE_PLAN', message: 'Switch on at least one plan before switching the service on.' });
      }
      const diff = changes(before, body);
      if (!Object.keys(diff).length) return { changed: false };
      await tx.service.update({ where: { id }, data: body, select: { id: true } });
      await tx.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'CATALOGUE_SERVICE_UPDATED', entity: 'service', entityId: id, metadata: { changes: diff } as object }, select: { id: true } });
      return { changed: true };
    });
    this.catalogue.invalidate();
    return result;
  }

  async updatePlan(admin: { id: string }, serviceId: string, code: string, body: UpdatePlan) {
    const db = this.prisma.db;
    const result = await db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "services" WHERE "id" = ${serviceId} FOR UPDATE`;
      if (!locked) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND', message: 'Service not found.' });
      const plan = await tx.servicePlan.findUnique({
        where: { serviceId_code: { serviceId, code } },
        select: { id: true, nameEn: true, nameHi: true, pricePaise: true, timeline: true, isActive: true, sortOrder: true },
      });
      if (!plan) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan not found.' });
      if (body.isActive === false && plan.isActive) {
        const others = await tx.servicePlan.count({ where: { serviceId, isActive: true, id: { not: plan.id } } });
        const service = await tx.service.findUniqueOrThrow({ where: { id: serviceId }, select: { isActive: true } });
        if (others === 0 && service.isActive) throw new ConflictException({ code: 'LAST_ACTIVE_PLAN', message: 'A service that is on needs at least one plan. Switch the service off first.' });
      }
      const timeline = (plan.timeline ?? {}) as { en?: string; hi?: string };
      const { timelineEn, timelineHi, ...rest } = body;
      const next = {
        ...rest,
        ...(timelineEn !== undefined || timelineHi !== undefined ? { timeline: { en: timelineEn ?? timeline.en ?? '', hi: timelineHi ?? timeline.hi ?? '' } } : {}),
      };
      const diff = changes(plan as unknown as Record<string, unknown>, next);
      if (!Object.keys(diff).length) return { changed: false };
      await tx.servicePlan.update({ where: { id: plan.id }, data: next, select: { id: true } });
      await tx.service.update({ where: { id: serviceId }, data: { updatedAt: new Date() }, select: { id: true } });
      await tx.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'CATALOGUE_PLAN_UPDATED', entity: 'service_plan', entityId: plan.id, metadata: { serviceId, code, changes: diff } as object }, select: { id: true } });
      return { changed: true };
    });
    this.catalogue.invalidate();
    return result;
  }
}

@Roles('ADMIN')
@Controller('admin/catalogue')
export class AdminCatalogueController {
  constructor(private readonly admin: CatalogueAdminService) {}

  /** Every service and plan, including the ones switched off. */
  @Get()
  list() {
    return this.admin.list();
  }

  @Patch('services/:serviceId')
  updateService(@CurrentUser() user: AuthUser, @Param('serviceId', serviceId) id: string, @Body({ schema: updateServiceSchema }) body: UpdateService) {
    return this.admin.updateService(user, id, body);
  }

  @Patch('services/:serviceId/plans/:code')
  updatePlan(@CurrentUser() user: AuthUser, @Param('serviceId', serviceId) id: string, @Param('code', planCode) code: string, @Body({ schema: updatePlanSchema }) body: UpdatePlan) {
    return this.admin.updatePlan(user, id, code, body);
  }
}

