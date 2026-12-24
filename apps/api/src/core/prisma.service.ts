import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, type PrismaClient } from '@naamsaathi/db';
import { ENV, type Env } from '../config/env.js';

/** The single Prisma client for this process (pool + statement timeout set in @naamsaathi/db). */
@Injectable()
export class PrismaService implements OnApplicationShutdown {
  readonly db: PrismaClient;

  constructor(@Inject(ENV) env: Env) {
    this.db = createPrismaClient(env.DATABASE_URL);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}
