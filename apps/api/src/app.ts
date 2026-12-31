import { MonitoringModule } from './monitoring/monitoring.js';
import { AdminUsersModule } from './users/admin-users.js';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import { DynamicModule, Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { AuthModule } from './auth/auth.module.js';
import { acceptSealedBodies } from './auth/sealed-body.js';
import type { Env } from './config/env.js';
import { CoreModule, type CoreOverrides } from './core/core.module.js';
import { AllExceptionsFilter } from './core/exception.filter.js';
import { LawyersModule } from './lawyers/lawyers.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { CustomerController } from './portals/customer.controller.js';
import { DashboardController } from './portals/dashboard.js';
import { AdminController, HealthController, LawyerController } from './portals/staff.controllers.js';

@Module({})
export class AppModule {
  static register(env: Env, overrides: CoreOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot(env, overrides),
        // Default: 120 requests a minute per IP; sensitive routes set stricter limits.
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),
        AuthModule,
        OrdersModule,
        PaymentsModule,
        LawyersModule,
        PrivacyModule,
        AdminUsersModule,
        MonitoringModule,
      ],
      // The throttler guard is registered in AuthModule, right after the auth guard.
      controllers: [HealthController, CustomerController, AdminController, DashboardController, LawyerController],
    };
  }
}

/** Builds the app (used by main.ts and by the end-to-end tests). */
export async function createApp(env: Env, overrides: CoreOverrides = {}): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    // only Caddy (same server) may tell us the client address; anyone else's X-Forwarded-For is ignored
    trustProxy: ['127.0.0.1', '::1'],
    bodyLimit: 1_048_576, // 1 MB JSON; file uploads go straight to S3 with pre-signed URLs
    requestIdHeader: false, // never trust a client-chosen request ID
    genReqId: () => randomUUID(),
    logger:
      env.NODE_ENV === 'production'
        ? {
            level: 'info',
            redact: {
              paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
              censor: '[redacted]',
            },
            // no client IP and no query string in the logs (personal data stays in the database, encrypted)
            serializers: {
              req: (req: { method?: string; url?: string; id?: string }) => ({ method: req.method, url: (req.url ?? '').split('?')[0], id: req.id }),
            },
          }
        : false,
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule.register(env, overrides), adapter, {
    logger: env.NODE_ENV === 'test' ? ['error', 'warn'] : undefined,
    // keeps the exact request bytes for webhook signature checks (req.rawBody)
    rawBody: true,
  });

  await app.register(fastifyCookie);
  await app.register(fastifyHelmet, {
    // JSON API: nothing may be framed or load sub-resources
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
    },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  // Responses carry personal data: never cache them (routes that may be cached, like the public
  // catalogue, set their own Cache-Control).
  app.getHttpAdapter().getInstance().addHook('onSend', async (_req, reply, payload) => {
    if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    return payload;
  });
  app.enableCors({
    origin: [env.WEB_URL, env.ADMIN_URL, env.LAWYER_URL],
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type'],
    maxAge: 600,
  });
  // login and signup bodies arrive encrypted (auth/sealed-body.ts)
  acceptSealedBodies(app.getHttpAdapter().getInstance(), { plaintextOk: env.AUTH_PLAINTEXT_OK });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
  return app;
}
