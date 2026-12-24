import { Controller, Get, Header, NotFoundException, Param } from '@nestjs/common';
import { SERVICE_ID_RX } from '@naamsaathi/shared';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { CatalogueService } from './catalogue.service.js';

const serviceIdSchema = z.string().regex(SERVICE_ID_RX);

/** Public service catalogue, used by the website (server-rendered pages and the order wizard). */
@Public()
@Controller('catalogue')
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('services')
  @Header('Cache-Control', 'public, max-age=60')
  async list() {
    const services = await this.catalogue.list();
    return {
      items: services.map((s) => ({
        id: s.id,
        group: s.group,
        name: s.name,
        description: s.description,
        /** lowest price before GST ("from ₹3,999") */
        fromPricePaise: s.plans.length ? Math.min(...s.plans.map((p) => p.pricePaise)) : s.basePricePaise,
        gstBps: s.gstBps,
        unitLabel: s.config.pricingRules?.unitLabel ?? null,
        needsDelivery: s.needsDelivery,
      })),
    };
  }

  @Get('services/:id')
  @Header('Cache-Control', 'public, max-age=60')
  async detail(@Param('id', { schema: serviceIdSchema }) id: string) {
    const s = await this.catalogue.get(id);
    if (!s) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND', message: 'This service is not available.' });
    return {
      id: s.id,
      group: s.group,
      name: s.name,
      description: s.description,
      basePricePaise: s.basePricePaise,
      gstBps: s.gstBps,
      needsDelivery: s.needsDelivery,
      caseTypes: s.config.formSchema.caseTypes ?? [],
      fields: s.config.formSchema.fields,
      stages: s.config.stages,
      documents: s.config.documents,
      pricingRules: s.config.pricingRules,
      plans: s.plans.map(({ id: _id, ...p }) => p),
    };
  }
}
