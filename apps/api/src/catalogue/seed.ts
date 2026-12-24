import type { PrismaClient } from '@naamsaathi/db';
import { serviceConfigSchema } from '@naamsaathi/shared';
import { CATALOGUE, type SeedService } from './catalogue.data.js';

/**
 * Writes the catalogue (insert or update, by id). Every service's config is checked with the
 * shared schema first, so a broken config never reaches the database. Plans missing from the
 * seed are switched off, never deleted (old orders still point at them).
 */
export async function seedCatalogue(db: PrismaClient, services: readonly SeedService[] = CATALOGUE): Promise<number> {
  const checked = services.map((s) => {
    const parsed = serviceConfigSchema.safeParse(s.config);
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`Service "${s.id}" has an invalid config: ${why}`);
    }
    return { ...s, config: parsed.data };
  });

  await db.$transaction(async (tx) => {
    for (const [i, s] of checked.entries()) {
      const data = {
        group: s.group,
        nameEn: s.name.en,
        nameHi: s.name.hi,
        descriptionEn: s.description.en,
        descriptionHi: s.description.hi,
        basePricePaise: s.basePricePaise,
        formSchema: s.config.formSchema,
        stages: s.config.stages,
        documents: s.config.documents,
        pricingRules: s.config.pricingRules ?? undefined,
        needsDelivery: s.needsDelivery,
        allowsPartialPayment: s.plans.some((p) => p.allowsPartialPayment),
        sortOrder: i,
        isActive: true,
      };
      await tx.service.upsert({ where: { id: s.id }, create: { id: s.id, ...data }, update: data, select: { id: true } });

      for (const [j, p] of s.plans.entries()) {
        const plan = {
          nameEn: p.name.en,
          nameHi: p.name.hi,
          pricePaise: p.pricePaise,
          allowsPartialPayment: p.allowsPartialPayment,
          features: p.features,
          timeline: p.timeline,
          sortOrder: j,
          isActive: true,
        };
        await tx.servicePlan.upsert({
          where: { serviceId_code: { serviceId: s.id, code: p.code } },
          create: { serviceId: s.id, code: p.code, ...plan },
          update: plan,
          select: { id: true },
        });
      }
      await tx.servicePlan.updateMany({
        where: { serviceId: s.id, code: { notIn: s.plans.map((p) => p.code) } },
        data: { isActive: false },
      });
    }
  });
  return checked.length;
}
