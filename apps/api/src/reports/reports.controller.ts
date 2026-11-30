import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { isBranchScoped } from '@mrs/shared-types';
import { z } from 'zod';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { RangeQuery, resolveRange } from '../common/date-range';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from './reports.service';

const BranchQuery = z.object({ branchId: z.string().uuid().optional() });

/** Owners: all branches or one. Managers: their branches only, and never profit. */
function branchFilter(user: AuthUser, branchId?: string): { branchId?: string | { in: string[] } } {
  if (branchId) {
    assertBranchAccess(user, branchId);
    return { branchId };
  }
  if (isBranchScoped(user.role)) {
    if (!user.branchIds.length) throw new BadRequestException('You are not assigned to a branch');
    return { branchId: { in: user.branchIds } };
  }
  return {};
}

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
  ) {}

  @Get('dashboard')
  @RequirePermissions('reports.sales')
  dashboard(@CurrentUser() user: AuthUser, @Query(new ZodPipe(BranchQuery)) q: z.infer<typeof BranchQuery>) {
    const filter = branchFilter(user, q.branchId);
    return this.prisma.withTenant(orgOf(user), (tx) => this.reports.dashboard(tx, filter));
  }

  @Get('sales')
  @RequirePermissions('reports.sales')
  sales(@CurrentUser() user: AuthUser, @Query(new ZodPipe(RangeQuery)) q: RangeQuery) {
    const filter = branchFilter(user, q.branchId);
    const range = resolveRange(q);
    return this.prisma.withTenant(orgOf(user), (tx) => this.reports.sales(tx, range, filter));
  }

  @Get('profit')
  @RequirePermissions('reports.profit')
  profit(@CurrentUser() user: AuthUser, @Query(new ZodPipe(RangeQuery)) q: RangeQuery) {
    const filter = branchFilter(user, q.branchId);
    const range = resolveRange(q);
    return this.prisma.withTenant(orgOf(user), (tx) => this.reports.profit(tx, range, filter));
  }
}
