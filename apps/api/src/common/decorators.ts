import { createParamDecorator, ExecutionContext, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { Permission } from '@mrs/shared-types';
import type { AuthedRequest, AuthUser } from './auth-user';

export const IS_PUBLIC = 'isPublic';
export const PERMISSIONS_KEY = 'permissions';
export const ACTIVE_SUBSCRIPTION_KEY = 'activeSubscription';
export const ALLOW_QUERY_TOKEN = 'allowQueryToken';

/** Skip authentication (login, signup, health, public plan list). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** User must hold every listed permission (see packages/shared-types/src/roles.ts). */
export const RequirePermissions = (...permissions: Permission[]) => SetMetadata(PERMISSIONS_KEY, permissions);

/**
 * Soft restriction: an expired SaaS subscription may still read data and settle existing bills,
 * but endpoints marked with this decorator (creating branches, staff, ...) are blocked.
 */
export const RequireActiveSubscription = () => SetMetadata(ACTIVE_SUBSCRIPTION_KEY, true);

/** Accept `?access_token=` (only for EventSource streams, which cannot send headers). */
export const AllowQueryToken = () => SetMetadata(ALLOW_QUERY_TOKEN, true);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.user) throw new UnauthorizedException();
  return req.user;
});
