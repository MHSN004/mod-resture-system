import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { businessDay, isBranchScoped, PAYMENT_METHODS } from '@mrs/shared-types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { RangeQuery, resolveRange } from '../common/date-range';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { PositiveRupeesToPaisa } from '../common/money-input';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService, type TenantTx } from '../prisma/prisma.service';

export const EXPENSE_CATEGORIES = ['INGREDIENTS', 'SALARIES', 'RENT', 'UTILITIES', 'GAS', 'MAINTENANCE', 'MARKETING', 'SUPPLIES', 'OTHER'] as const;

const ExpenseDto = z.object({
  branchId: z.string().uuid(),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: PositiveRupeesToPaisa,
  spentOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(), // default: today (PKT)
  method: z.enum(PAYMENT_METHODS).optional(),
  vendor: z.string().trim().max(100).optional(),
  note: z.string().trim().max(300).optional(),
});
type ExpenseDto = z.infer<typeof ExpenseDto>;
const UpdateExpenseDto = ExpenseDto.omit({ branchId: true }).partial();
type UpdateExpenseDto = z.infer<typeof UpdateExpenseDto>;

const ListQuery = RangeQuery.extend({ category: z.enum(EXPENSE_CATEGORIES).optional() });

/** Managers record expenses for their branches and may fix their own entries; the owner can fix any. */
@Controller('expenses')
@RequirePermissions('expenses.manage')
export class ExpensesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(ListQuery)) q: z.infer<typeof ListQuery>) {
    if (q.branchId) assertBranchAccess(user, q.branchId);
    const range = resolveRange(q);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const where = {
        spentOn: { gte: range.fromDate, lte: range.toDate },
        ...(q.category ? { category: q.category } : {}),
        ...(q.branchId ? { branchId: q.branchId } : isBranchScoped(user.role) ? { branchId: { in: user.branchIds } } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.expense.findMany({ where, orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }], take: 500, include: { branch: { select: { name: true, code: true } } } }),
        tx.expense.aggregate({ where, _sum: { amount: true } }),
      ]);
      return { from: range.from, to: range.to, total: total._sum.amount ?? 0, expenses: rows };
    });
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(ExpenseDto)) dto: ExpenseDto) {
    assertBranchAccess(user, dto.branchId);
    const orgId = orgOf(user);
    const spentOn = dto.spentOn ?? businessDay();
    if (spentOn > businessDay()) throw new BadRequestException('Expense date cannot be in the future');
    return this.prisma.withTenant(orgId, async (tx) => {
      if (!(await tx.branch.findUnique({ where: { id: dto.branchId }, select: { id: true } }))) throw new NotFoundException('Branch not found');
      const expense = await tx.expense.create({
        data: { ...dto, spentOn: new Date(`${spentOn}T00:00:00Z`), organizationId: orgId, createdById: user.id },
      });
      await this.audit.log(tx, user, { action: 'expense.create', entity: 'expense', entityId: expense.id, branchId: dto.branchId, data: { ...dto, spentOn } });
      return expense;
    });
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(UpdateExpenseDto)) dto: UpdateExpenseDto) {
    if (dto.spentOn && dto.spentOn > businessDay()) throw new BadRequestException('Expense date cannot be in the future');
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const current = await this.loadEditable(tx, user, id);
      const { spentOn, ...rest } = dto;
      const expense = await tx.expense.update({
        where: { id },
        data: { ...rest, ...(spentOn ? { spentOn: new Date(`${spentOn}T00:00:00Z`) } : {}) },
      });
      await this.audit.log(tx, user, {
        action: 'expense.update',
        entity: 'expense',
        entityId: id,
        branchId: current.branchId,
        data: { before: { amount: current.amount, category: current.category }, changes: dto },
      });
      return expense;
    });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.prisma.withTenant(orgOf(user), async (tx) => {
      const current = await this.loadEditable(tx, user, id);
      await tx.expense.delete({ where: { id } });
      await this.audit.log(tx, user, {
        action: 'expense.delete',
        entity: 'expense',
        entityId: id,
        branchId: current.branchId,
        data: { amount: current.amount, category: current.category, spentOn: current.spentOn.toISOString().slice(0, 10) },
      });
    });
  }

  private async loadEditable(tx: TenantTx, user: AuthUser, id: string) {
    const expense = await tx.expense.findUnique({ where: { id } });
    if (!expense) throw new NotFoundException('Expense not found');
    assertBranchAccess(user, expense.branchId);
    if (user.role !== 'OWNER' && expense.createdById !== user.id) throw new ForbiddenException('Only the owner can change entries made by others');
    return expense;
  }
}
