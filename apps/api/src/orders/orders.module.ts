import { Module } from '@nestjs/common';
import { AdminCatalogueController, CatalogueAdminService } from '../catalogue/catalogue-admin.js';
import { CatalogueController } from '../catalogue/catalogue.controller.js';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { UploadFlow } from '../storage/upload-flow.js';
import { DocumentsService } from './documents.service.js';
import { DraftsService } from './drafts.service.js';
import { CouriersService } from './couriers.service.js';
import { FilesService } from './files.service.js';
import { OrderActionsService } from './order-actions.service.js';
import { AdminOrdersController, CustomerOrdersController, LawyerCaseController } from './orders.controllers.js';
import { OrdersService } from './orders.service.js';

/** Service catalogue, orders, documents, drafts and the team's order actions. */
@Module({
  controllers: [CatalogueController, AdminCatalogueController, CustomerOrdersController, AdminOrdersController, LawyerCaseController],
  providers: [CatalogueService, CatalogueAdminService, OrdersService, DocumentsService, DraftsService, FilesService, CouriersService, OrderActionsService, UploadFlow],
  exports: [CatalogueService, OrdersService, UploadFlow],
})
export class OrdersModule {}
