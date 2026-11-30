import { ForbiddenException } from '@nestjs/common';
import { isBranchScoped } from '@mrs/shared-types';
import type { AuthUser } from './auth-user';

/** Tenant id of the signed-in user; super admins have none and cannot call tenant endpoints. */
export function orgOf(user: AuthUser): string {
  if (!user.organizationId) throw new ForbiddenException('This action needs a restaurant account');
  return user.organizationId;
}

export function canAccessBranch(user: AuthUser, branchId: string): boolean {
  return !isBranchScoped(user.role) || user.branchIds.includes(branchId);
}

export function assertBranchAccess(user: AuthUser, branchId: string): void {
  if (!canAccessBranch(user, branchId)) throw new ForbiddenException('No access to this branch');
}

export function isSubscriptionActive(
  sub: { status: string; currentPeriodEnd: Date } | null | undefined,
  now = new Date(),
): boolean {
  if (!sub) return false;
  return (sub.status === 'TRIAL' || sub.status === 'ACTIVE') && sub.currentPeriodEnd.getTime() > now.getTime();
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** Calendar months, clamped to the month's last day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
