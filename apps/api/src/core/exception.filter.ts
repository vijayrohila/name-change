import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { recordServerError } from '../monitoring/error-counter.js';
import { StorageNotConfiguredError } from '../storage/object-storage.js';

/**
 * Known errors keep their status and message. Anything unexpected becomes a plain 500 with a
 * request ID: no stack trace, SQL or data ever reaches the client, and the log line has only the
 * error type and code (Prisma messages can include query arguments, so they are not logged).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<FastifyRequest>();
    const reply = ctx.getResponse<FastifyReply>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const res = exception.getResponse();
      const body = typeof res === 'string' ? { statusCode: status, message: res } : (res as Record<string, unknown>);
      void reply.status(status).send({ ...body, requestId: req.id });
      return;
    }

    // a bucket set but no AWS keys (e.g. a developer machine): the same clear answer, not a 500
    const noAwsKeys = exception instanceof Error && exception.name === 'CredentialsProviderError';
    if (exception instanceof StorageNotConfiguredError || noAwsKeys) {
      this.log.error(`${req.method} ${req.routeOptions?.url ?? '?'} [${req.id}]: file storage is not configured${noAwsKeys ? ' (no AWS credentials)' : ''}`);
      void reply.status(503).send({ statusCode: 503, code: 'STORAGE_UNAVAILABLE', message: 'File upload is not available right now.', requestId: req.id });
      return;
    }

    recordServerError(); // watched by the health check (a burst of these emails the admins)
    const name = exception instanceof Error ? exception.name : 'UnknownError';
    const code = (exception as { code?: unknown })?.code;
    this.log.error(`${req.method} ${req.routeOptions?.url ?? '?'} failed [${req.id}]: ${name}${code ? ` (${String(code)})` : ''}`);
    void reply.status(500).send({ statusCode: 500, message: 'Something went wrong. Please try again.', requestId: req.id });
  }
}
