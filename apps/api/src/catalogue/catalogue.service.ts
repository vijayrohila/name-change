import { Injectable, Logger } from '@nestjs/common';
import { serviceConfigSchema, type BiText, type ServiceConfig } from '@naamsaathi/shared';
import { PrismaService } from '../core/prisma.service.js';

export interface PlanView {
  id: string;
  code: string;
  name: BiText;
  pricePaise: number;
  allowsPartialPayment: boolean;
  features: unknown;
  timeline: unknown;
}

export interface ServiceView {
  id: string;
  group: 'NAME_CHANGE' | 'LEGAL_DOCUMENTS';
  name: BiText;
  description: BiText;
  basePricePaise: number;
  gstBps: number;
  needsDelivery: boolean;
  isActive: boolean;
  config: ServiceConfig;
  /** active plans only, in display order */
  plans: PlanView[];
}

const TTL_MS = 60_000;

/**
 * The service catalogue changes rarely, so it is read once a minute at most (docs/STANDARDS.md 3:
 * cache rarely-changing data in memory). The cache holds inactive services too, because old
 * orders still need their stages and checklist.
 */
@Injectable()
export class CatalogueService {
  private readonly log = new Logger(CatalogueService.name);
  private cache: { at: number; byId: Map<string, ServiceView>; loading?: Promise<Map<string, ServiceView>> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<ServiceView[]> {
    return [...(await this.all()).values()].filter((s) => s.isActive);
  }

  async get(id: string, opts: { includeInactive?: boolean } = {}): Promise<ServiceView | undefined> {
    const s = (await this.all()).get(id);
    return s && (s.isActive || opts.includeInactive) ? s : undefined;
  }

  /** Call after an admin edits services or plans. */
  invalidate(): void {
    this.cache = null;
  }

  private async all(): Promise<Map<string, ServiceView>> {
    if (this.cache && Date.now() - this.cache.at < TTL_MS) return this.cache.byId;
    // One load at a time, even when many requests arrive together after expiry.
    if (this.cache?.loading) return this.cache.loading;
    const loading = this.load();
    this.cache = { at: this.cache?.at ?? 0, byId: this.cache?.byId ?? new Map(), loading };
    try {
      const byId = await loading;
      this.cache = { at: Date.now(), byId };
      return byId;
    } catch (e) {
      this.cache = null;
      throw e;
    }
  }

  private async load(): Promise<Map<string, ServiceView>> {
    const rows = await this.prisma.db.service.findMany({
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
        pricingRules: true,
        formSchema: true,
        stages: true,
        documents: true,
        needsDelivery: true,
        isActive: true,
        plans: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: { id: true, code: true, nameEn: true, nameHi: true, pricePaise: true, allowsPartialPayment: true, features: true, timeline: true },
        },
      },
    });
    const byId = new Map<string, ServiceView>();
    for (const r of rows) {
      const parsed = serviceConfigSchema.safeParse({
        formSchema: r.formSchema,
        stages: r.stages,
        documents: r.documents,
        pricingRules: r.pricingRules ?? null,
      });
      if (!parsed.success) {
        // A broken row must not take the whole catalogue down; it is left out and logged by id.
        this.log.error(`Service ${r.id} has an invalid config and is hidden`);
        continue;
      }
      byId.set(r.id, {
        id: r.id,
        group: r.group,
        name: { en: r.nameEn, hi: r.nameHi },
        description: { en: r.descriptionEn, hi: r.descriptionHi },
        basePricePaise: r.basePricePaise,
        gstBps: r.gstBps,
        needsDelivery: r.needsDelivery,
        isActive: r.isActive,
        config: parsed.data,
        plans: r.plans.map((p) => ({
          id: p.id,
          code: p.code,
          name: { en: p.nameEn, hi: p.nameHi },
          pricePaise: p.pricePaise,
          allowsPartialPayment: p.allowsPartialPayment,
          features: p.features,
          timeline: p.timeline,
        })),
      });
    }
    return byId;
  }
}
