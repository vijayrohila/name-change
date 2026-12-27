import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@naamsaathi/shared';

export const IS_PUBLIC = 'auth:isPublic';
export const ROLES = 'auth:roles';

/** Route needs no login (health, OTP request/verify, refresh, logout). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Roles allowed on a controller or route. Routes without @Roles or @Public are refused (deny by default). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const ALLOW_PENDING_PASSWORD = 'auth:allowPendingPassword';
/** Open even while the staff member still has to replace their first password (me, change password). */
export const AllowPendingPasswordChange = () => SetMetadata(ALLOW_PENDING_PASSWORD, true);

export interface AuthUser {
  id: string;
  role: Role;
  sessionId: string;
  passwordChangeRequired?: boolean;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<{ user: AuthUser }>().user,
);
