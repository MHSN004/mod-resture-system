import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import type { Role } from '@mrs/shared-types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthService, PUBLIC_USER_SELECT } from '../auth/auth.service';
import { Email, Password, PkPhone } from '../auth/dto';
import { hashPassword } from '../auth/password';
import { orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequireActiveSubscription, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService, type TenantTx } from '../prisma/prisma.service';

const StaffRole = z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN']);
const BranchIds = z
  .array(z.string().uuid())
  .min(1, 'Assign at least one branch')
  .max(100)
  .transform((ids) => [...new Set(ids)]);

const CreateStaffDto = z.object({
  name: z.string().trim().min(2).max(100),
  email: Email,
  phone: PkPhone,
  password: Password,
  role: StaffRole,
  branchIds: BranchIds,
});
type CreateStaffDto = z.infer<typeof CreateStaffDto>;

const UpdateStaffDto = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: PkPhone,
  role: StaffRole.optional(),
  branchIds: BranchIds.optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
type UpdateStaffDto = z.infer<typeof UpdateStaffDto>;

const ResetPasswordDto = z.object({ password: Password });
type ResetPasswordDto = z.infer<typeof ResetPasswordDto>;

const STAFF_SELECT = {
  ...PUBLIC_USER_SELECT,
  branches: { select: { branch: { select: { id: true, name: true, code: true } } } },
} as const;

/** Managers may only hire and manage cashiers, waiters and kitchen staff in their own branches. */
const MANAGER_ASSIGNABLE: readonly Role[] = ['CASHIER', 'WAITER', 'KITCHEN'];

@Controller('staff')
@RequirePermissions('staff.manage')
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const orgId = orgOf(user);
    const rows = await this.prisma.withTenant(orgId, (tx) =>
      tx.user.findMany({
        where: {
          organizationId: orgId,
          role: { not: 'OWNER' },
          ...(user.role === 'MANAGER' ? { branches: { some: { branchId: { in: user.branchIds } } } } : {}),
        },
        orderBy: { createdAt: 'asc' },
        select: STAFF_SELECT,
      }),
    );
    return rows.map(flattenBranches);
  }

  @Post()
  @RequireActiveSubscription()
  async create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(CreateStaffDto)) dto: CreateStaffDto) {
    const orgId = orgOf(user);
    this.assertCanAssign(user, dto.role, dto.branchIds);
    const passwordHash = await hashPassword(dto.password);

    const created = await this.prisma.withTenant(orgId, async (tx) => {
      await assertBranchesExist(tx, dto.branchIds);
      const sub = await tx.subscription.findUnique({ where: { organizationId: orgId }, include: { plan: true } });
      const staffCount = await tx.user.count({ where: { organizationId: orgId, role: { not: 'OWNER' } } });
      if (!sub || staffCount >= sub.plan.maxStaff) {
        throw new ForbiddenException({
          code: 'PLAN_LIMIT',
          message: `Your plan allows ${sub?.plan.maxStaff ?? 0} staff account(s). Upgrade to add more.`,
        });
      }
      const staff = await tx.user.create({
        data: {
          organizationId: orgId,
          name: dto.name,
          email: dto.email,
          phone: dto.phone,
          passwordHash,
          role: dto.role,
          branches: { create: dto.branchIds.map((branchId) => ({ branchId, organizationId: orgId })) },
        },
        select: STAFF_SELECT,
      });
      await this.audit.log(tx, user, {
        action: 'staff.create',
        entity: 'user',
        entityId: staff.id,
        data: { role: dto.role, branchIds: dto.branchIds, email: dto.email },
      });
      return staff;
    });
    return flattenBranches(created);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateStaffDto)) dto: UpdateStaffDto,
  ) {
    const orgId = orgOf(user);
    if (id === user.id) throw new BadRequestException('You cannot change your own role, branches or status');

    const updated = await this.prisma.withTenant(orgId, async (tx) => {
      const target = await this.loadManageable(tx, user, id);
      const nextRole = dto.role ?? target.role;
      const nextBranches = dto.branchIds ?? target.branches.map((b) => b.branchId);
      this.assertCanAssign(user, nextRole, nextBranches);
      if (dto.branchIds) {
        await assertBranchesExist(tx, dto.branchIds);
        await tx.branchMember.deleteMany({ where: { userId: id } });
        await tx.branchMember.createMany({
          data: dto.branchIds.map((branchId) => ({ branchId, userId: id, organizationId: orgId })),
        });
      }
      const staff = await tx.user.update({
        where: { id },
        data: { name: dto.name, phone: dto.phone, role: dto.role, status: dto.status },
        select: STAFF_SELECT,
      });
      await this.audit.log(tx, user, {
        action: dto.status === 'DISABLED' ? 'staff.disable' : 'staff.update',
        entity: 'user',
        entityId: id,
        data: dto,
      });
      return staff;
    });
    if (dto.status === 'DISABLED') await this.auth.revokeAllForUser(id);
    return flattenBranches(updated);
  }

  @Post(':id/reset-password')
  @HttpCode(204)
  async resetPassword(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(ResetPasswordDto)) dto: ResetPasswordDto,
  ): Promise<void> {
    const orgId = orgOf(user);
    const passwordHash = await hashPassword(dto.password);
    await this.prisma.withTenant(orgId, async (tx) => {
      await this.loadManageable(tx, user, id);
      await tx.user.update({ where: { id }, data: { passwordHash } });
      await this.audit.log(tx, user, { action: 'staff.reset_password', entity: 'user', entityId: id });
    });
    await this.auth.revokeAllForUser(id);
  }

  /** Target must be staff (not the owner) of this organization and, for managers, inside their branches. */
  private async loadManageable(tx: TenantTx, user: AuthUser, id: string) {
    const target = await tx.user.findUnique({
      where: { id },
      select: { id: true, role: true, branches: { select: { branchId: true } } },
    });
    if (!target || target.role === 'OWNER') throw new NotFoundException('Staff member not found');
    if (user.role === 'MANAGER') {
      const inScope = target.branches.length > 0 && target.branches.every((b) => user.branchIds.includes(b.branchId));
      if (!MANAGER_ASSIGNABLE.includes(target.role) || !inScope) {
        throw new ForbiddenException('Managers can only manage cashiers, waiters and kitchen staff in their branches');
      }
    }
    return target;
  }

  private assertCanAssign(user: AuthUser, role: Role, branchIds: string[]): void {
    if (user.role === 'OWNER') return;
    if (user.role !== 'MANAGER' || !MANAGER_ASSIGNABLE.includes(role)) {
      throw new ForbiddenException('Only the owner can create or promote managers');
    }
    if (!branchIds.every((b) => user.branchIds.includes(b))) {
      throw new ForbiddenException('You can only assign your own branches');
    }
  }
}

async function assertBranchesExist(tx: TenantTx, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  const found = await tx.branch.count({ where: { id: { in: unique } } }); // RLS: only this tenant's branches
  if (found !== unique.length) throw new BadRequestException('One or more branches do not exist');
}

function flattenBranches<T extends { branches: { branch: { id: string; name: string; code: string } }[] }>(u: T) {
  const { branches, ...rest } = u;
  return { ...rest, branches: branches.map((b) => b.branch) };
}
