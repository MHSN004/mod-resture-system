import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { isBranchScoped } from '@mrs/shared-types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { PkPhone } from '../auth/dto';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequireActiveSubscription, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const Bps = z.number().int().min(0).max(10_000);

const CreateBranchDto = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,6}$/, 'Use 2-6 letters or digits, e.g. GLB'),
  city: z.string().trim().min(2).max(60),
  address: z.string().trim().max(300).optional(),
  phone: PkPhone,
  taxBps: Bps.default(0),
  serviceChargeBps: Bps.default(0),
});
type CreateBranchDto = z.infer<typeof CreateBranchDto>;

const UpdateBranchDto = CreateBranchDto.partial().extend({ isActive: z.boolean().optional() });
type UpdateBranchDto = z.infer<typeof UpdateBranchDto>;

@Controller('branches')
export class BranchesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Owners see all branches; branch staff only the ones they are assigned to. */
  @Get()
  list(@CurrentUser() user: AuthUser) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, (tx) =>
      tx.branch.findMany({
        where: isBranchScoped(user.role) ? { id: { in: user.branchIds } } : {},
        orderBy: { createdAt: 'asc' },
      }),
    );
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    assertBranchAccess(user, id);
    const branch = await this.prisma.withTenant(orgOf(user), (tx) => tx.branch.findUnique({ where: { id } }));
    if (!branch) throw new NotFoundException('Branch not found');
    return branch;
  }

  @Post()
  @RequirePermissions('branch.manage')
  @RequireActiveSubscription()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(CreateBranchDto)) dto: CreateBranchDto) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { organizationId: orgId }, include: { plan: true } });
      const count = await tx.branch.count({ where: { organizationId: orgId } });
      if (!sub || count >= sub.plan.maxBranches) {
        throw new ForbiddenException({
          code: 'PLAN_LIMIT',
          message: `Your plan allows ${sub?.plan.maxBranches ?? 0} branch(es). Upgrade to add more.`,
        });
      }
      const branch = await tx.branch.create({ data: { ...dto, organizationId: orgId } });
      await this.audit.log(tx, user, { action: 'branch.create', entity: 'branch', entityId: branch.id, branchId: branch.id, data: dto });
      return branch;
    });
  }

  @Patch(':id')
  @RequirePermissions('branch.manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateBranchDto)) dto: UpdateBranchDto,
  ) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const exists = await tx.branch.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw new NotFoundException('Branch not found');
      const branch = await tx.branch.update({ where: { id }, data: dto });
      await this.audit.log(tx, user, { action: 'branch.update', entity: 'branch', entityId: id, branchId: id, data: dto });
      return branch;
    });
  }
}
