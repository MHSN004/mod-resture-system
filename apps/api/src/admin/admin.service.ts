import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { addMonths } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import type { CreatePlanDto, OrgStatusDto, PaymentListQuery, UpdatePlanDto } from './dto';

/** Platform owner operations. Runs on the owner connection (no tenant context). */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── Plans ─────────────

  listPlans() {
    return this.prisma.plan.findMany({
      orderBy: [{ sortOrder: 'asc' }, { monthlyPrice: 'asc' }],
      include: { _count: { select: { subscriptions: true } } },
    });
  }

  async createPlan(actor: AuthUser, dto: CreatePlanDto) {
    const { monthlyPriceRupees, ...rest } = dto;
    const plan = await this.prisma.plan.create({ data: { ...rest, monthlyPrice: monthlyPriceRupees * 100 } });
    await this.audit.log(this.prisma, actor, { action: 'plan.create', entity: 'plan', entityId: plan.id, data: dto });
    return plan;
  }

  async updatePlan(actor: AuthUser, id: string, dto: UpdatePlanDto) {
    const { monthlyPriceRupees, ...rest } = dto;
    const plan = await this.prisma.plan.update({
      where: { id },
      data: { ...rest, ...(monthlyPriceRupees !== undefined ? { monthlyPrice: monthlyPriceRupees * 100 } : {}) },
    });
    await this.audit.log(this.prisma, actor, { action: 'plan.update', entity: 'plan', entityId: id, data: dto });
    return plan;
  }

  // ───────────── Organizations ─────────────

  listOrganizations() {
    return this.prisma.organization.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        subscription: { include: { plan: { select: { id: true, code: true, name: true } } } },
        users: { where: { role: 'OWNER' }, select: { id: true, name: true, email: true, phone: true } },
        _count: { select: { branches: true, users: true } },
      },
    });
  }

  async setOrganizationStatus(actor: AuthUser, id: string, dto: OrgStatusDto) {
    const org = await this.prisma.organization.update({ where: { id }, data: { status: dto.status } });
    if (dto.status === 'SUSPENDED') {
      // Sign everyone out now; AuthGuard also blocks their remaining access tokens.
      await this.prisma.refreshToken.updateMany({
        where: { user: { organizationId: id }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    await this.audit.log(this.prisma, actor, {
      action: dto.status === 'SUSPENDED' ? 'organization.suspend' : 'organization.activate',
      entity: 'organization',
      entityId: id,
      organizationId: id,
      data: dto.reason ? { reason: dto.reason } : undefined,
    });
    return org;
  }

  // ───────────── Subscription payments ─────────────

  listPayments(q: PaymentListQuery) {
    return this.prisma.subscriptionPayment.findMany({
      where: { status: q.status, organizationId: q.organizationId },
      orderBy: { createdAt: 'desc' },
      include: { organization: { select: { id: true, name: true, slug: true } } },
      take: 200,
    });
  }

  /**
   * Approving extends the subscription by the paid months, starting from the later of now and the
   * current period end (renewing early never loses days), and switches to the paid plan.
   */
  async approvePayment(actor: AuthUser, id: string, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.subscriptionPayment.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'APPROVED', reviewedById: actor.id, reviewedAt: new Date(), reviewNote: note ?? null },
      });
      if (claimed.count !== 1) await this.explainNotPending(id);

      const payment = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id } });
      const sub = await tx.subscription.findUnique({ where: { organizationId: payment.organizationId } });
      const now = new Date();
      const start = sub && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
      const currentPeriodEnd = addMonths(start, payment.months);

      const subscription = await tx.subscription.upsert({
        where: { organizationId: payment.organizationId },
        create: { organizationId: payment.organizationId, planId: payment.planId, status: 'ACTIVE', currentPeriodEnd },
        update: { planId: payment.planId, status: 'ACTIVE', currentPeriodEnd },
      });
      await this.audit.log(tx, actor, {
        action: 'subscription.approve',
        entity: 'subscription_payment',
        entityId: id,
        organizationId: payment.organizationId,
        data: { months: payment.months, amount: payment.amount, currentPeriodEnd: currentPeriodEnd.toISOString() },
      });
      return { payment: { ...payment }, subscription };
    });
  }

  async rejectPayment(actor: AuthUser, id: string, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.subscriptionPayment.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedById: actor.id, reviewedAt: new Date(), reviewNote: note ?? null },
      });
      if (claimed.count !== 1) await this.explainNotPending(id);
      const payment = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id } });
      await this.audit.log(tx, actor, {
        action: 'subscription.reject',
        entity: 'subscription_payment',
        entityId: id,
        organizationId: payment.organizationId,
        data: note ? { note } : undefined,
      });
      return payment;
    });
  }

  private async explainNotPending(id: string): Promise<never> {
    const existing = await this.prisma.subscriptionPayment.findUnique({ where: { id }, select: { status: true } });
    if (!existing) throw new NotFoundException('Payment not found');
    throw new ConflictException(`Payment is already ${existing.status.toLowerCase()}`);
  }
}
