import { BadRequestException, Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { PAYMENT_METHODS } from '@mrs/shared-types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { PkPhone } from '../auth/dto';
import { orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, Public, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const UpdateOrgDto = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: PkPhone,
  ntn: z
    .string()
    .trim()
    .regex(/^[0-9]{7}(-[0-9])?$/, 'NTN looks like 1234567 or 1234567-8')
    .optional(),
});
type UpdateOrgDto = z.infer<typeof UpdateOrgDto>;

const SubmitPaymentDto = z.object({
  planId: z.string().uuid(),
  months: z.number().int().min(1).max(12),
  method: z.enum(PAYMENT_METHODS).refine((m) => m !== 'CASH' && m !== 'CARD', 'Pay by JazzCash, Easypaisa or bank transfer'),
  reference: z.string().trim().min(4).max(60),
});
type SubmitPaymentDto = z.infer<typeof SubmitPaymentDto>;

const PUBLIC_PLAN_SELECT = {
  id: true,
  code: true,
  name: true,
  description: true,
  monthlyPrice: true,
  maxBranches: true,
  maxStaff: true,
  trialDays: true,
} as const;

/** Public plan list for the pricing and signup pages. */
@Controller('plans')
export class PlansController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  list() {
    return this.prisma.plan.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { monthlyPrice: 'asc' }],
      select: PUBLIC_PLAN_SELECT,
    });
  }
}

@Controller('org')
export class OrgController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.prisma.withTenant(orgOf(user), (tx) =>
      tx.organization.findUniqueOrThrow({
        where: { id: orgOf(user) },
        select: { id: true, name: true, slug: true, phone: true, ntn: true, status: true, createdAt: true },
      }),
    );
  }

  @Patch()
  @RequirePermissions('org.settings')
  update(@CurrentUser() user: AuthUser, @Body(new ZodPipe(UpdateOrgDto)) dto: UpdateOrgDto) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const org = await tx.organization.update({ where: { id: orgId }, data: dto });
      await this.audit.log(tx, user, { action: 'organization.update', entity: 'organization', entityId: orgId, data: dto });
      return org;
    });
  }

  /** Current plan, status, usage against plan limits. */
  @Get('subscription')
  @RequirePermissions('org.settings')
  subscription(@CurrentUser() user: AuthUser) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const sub = await tx.subscription.findUnique({
        where: { organizationId: orgId },
        include: { plan: { select: PUBLIC_PLAN_SELECT } },
      });
      const [branches, staff] = await Promise.all([
        tx.branch.count({ where: { organizationId: orgId } }),
        tx.user.count({ where: { organizationId: orgId, role: { not: 'OWNER' } } }),
      ]);
      return { subscription: sub, active: user.subscriptionActive, usage: { branches, staff } };
    });
  }

  @Get('subscription-payments')
  @RequirePermissions('org.settings')
  payments(@CurrentUser() user: AuthUser) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, (tx) =>
      tx.subscriptionPayment.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    );
  }

  /**
   * Owner pays the platform outside the app (JazzCash/Easypaisa/bank) and submits the transaction ID.
   * The amount is computed from the plan price; the super admin approves or rejects.
   */
  @Post('subscription-payments')
  @RequirePermissions('org.settings')
  submitPayment(@CurrentUser() user: AuthUser, @Body(new ZodPipe(SubmitPaymentDto)) dto: SubmitPaymentDto) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const plan = await tx.plan.findFirst({ where: { id: dto.planId, isActive: true } });
      if (!plan) throw new BadRequestException('Plan is not available');
      if (plan.monthlyPrice === 0) throw new BadRequestException('This plan is free; ask the platform admin to switch you');
      const pending = await tx.subscriptionPayment.count({ where: { organizationId: orgId, status: 'PENDING' } });
      if (pending > 0) throw new BadRequestException('A payment is already waiting for approval');

      const payment = await tx.subscriptionPayment.create({
        data: {
          organizationId: orgId,
          planId: plan.id,
          months: dto.months,
          amount: plan.monthlyPrice * dto.months,
          method: dto.method,
          reference: dto.reference,
        },
      });
      await this.audit.log(tx, user, {
        action: 'subscription.payment_submit',
        entity: 'subscription_payment',
        entityId: payment.id,
        data: { planCode: plan.code, months: dto.months, amount: payment.amount },
      });
      return payment;
    });
  }
}
