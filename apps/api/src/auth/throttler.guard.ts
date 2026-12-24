import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AuthUser } from './decorators.js';

/**
 * Rate limits count per logged-in user, and per IP only before login. Many Indian mobile users
 * share one public IP (carrier NAT), so per-IP limits on logged-in routes would block strangers
 * for each other. Registered right after AuthGuard so `req.user` is already set.
 */
@Injectable()
export class UserAwareThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req['user'] as AuthUser | undefined;
    return user ? `user:${user.id}` : `ip:${String(req['ip'])}`;
  }
}
