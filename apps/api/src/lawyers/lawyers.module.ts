import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { AdminLawyersController, LawyerPanelController } from './lawyers.controllers.js';
import { LawyersService } from './lawyers.service.js';
import { PayoutsService } from './payouts.service.js';
import { TasksService } from './tasks.service.js';

/** Lawyers (added by the admin), their tasks and payouts; staff password change. */
@Module({
  imports: [OrdersModule],
  controllers: [AdminLawyersController, LawyerPanelController],
  providers: [LawyersService, TasksService, PayoutsService],
})
export class LawyersModule {}
