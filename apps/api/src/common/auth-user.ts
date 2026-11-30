import type { Role } from '@mrs/shared-types';
import type { Request } from 'express';

/** The signed-in user, loaded fresh from the database on every request by AuthGuard. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  organizationId: string | null;
  /** Branches a branch-scoped role may work in. Empty for OWNER/SUPER_ADMIN (they are not branch-limited). */
  branchIds: string[];
  subscriptionActive: boolean;
}

export type AuthedRequest = Request & { user?: AuthUser };

export interface JwtPayload {
  sub: string;
  role: Role;
  org: string | null;
}
