import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { businessDay } from '@mrs/shared-types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { RangeQuery, resolveRange } from '../common/date-range';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { RupeesToPaisa } from '../common/money-input';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService, type TenantTx } from '../prisma/prisma.service';
import { InventoryService } from './inventory.service';

const Qty = z.number().gt(0).max(1_000_000);
const Unit = z.enum(['KG', 'G', 'L', 'ML', 'PCS']);

const IngredientDto = z.object({ name: z.string().trim().min(1).max(80), unit: Unit, isActive: z.boolean().default(true) });
const UpdateIngredientDto = IngredientDto.partial();

const MovementDto = z
  .object({
    ingredientId: z.string().uuid(),
    type: z.enum(['PURCHASE', 'WASTE', 'ADJUSTMENT']),
    quantity: z.number().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, 'Quantity cannot be zero'),
    unitCost: RupeesToPaisa.optional(), // rupees per unit, purchases only
    note: z.string().trim().max(200).optional(),
    recordExpense: z.boolean().default(false), // purchases: also add an INGREDIENTS expense
  })
  .superRefine((d, ctx) => {
    if (d.type !== 'ADJUSTMENT' && d.quantity < 0) ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Enter a positive quantity' });
    if (d.type !== 'PURCHASE' && (d.unitCost !== undefined || d.recordExpense)) {
      ctx.addIssue({ code: 'custom', path: ['unitCost'], message: 'Cost only applies to purchases' });
    }
    if (d.recordExpense && !d.unitCost) ctx.addIssue({ code: 'custom', path: ['unitCost'], message: 'Enter the cost to record an expense' });
  });
type MovementDto = z.infer<typeof MovementDto>;

const CountDto = z.object({
  counts: z.array(z.object({ ingredientId: z.string().uuid(), quantity: z.number().min(0).max(1_000_000) })).min(1).max(500),
  note: z.string().trim().max(200).optional(),
});
const LowLevelDto = z.object({ lowStockLevel: z.number().min(0).max(1_000_000) });
const RecipeDto = z.object({ lines: z.array(z.object({ ingredientId: z.string().uuid(), quantity: Qty })).max(50) });
const MovementQuery = RangeQuery.extend({ ingredientId: z.string().uuid().optional() });

const num = (d: { toString(): string } | null | undefined) => (d === null || d === undefined ? 0 : Number(d.toString()));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

@Controller()
@RequirePermissions('inventory.manage')
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── Ingredients (organization-wide) ─────────────

  @Get('inventory/ingredients')
  ingredients(@CurrentUser() user: AuthUser) {
    return this.prisma.withTenant(orgOf(user), (tx) => tx.ingredient.findMany({ orderBy: { name: 'asc' } }));
  }

  @Post('inventory/ingredients')
  createIngredient(@CurrentUser() user: AuthUser, @Body(new ZodPipe(IngredientDto)) dto: z.infer<typeof IngredientDto>) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const ing = await tx.ingredient.create({ data: { ...dto, organizationId: orgId } });
      await this.audit.log(tx, user, { action: 'inventory.ingredient_create', entity: 'ingredient', entityId: ing.id, data: dto });
      return ing;
    });
  }

  @Patch('inventory/ingredients/:id')
  updateIngredient(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateIngredientDto)) dto: z.infer<typeof UpdateIngredientDto>,
  ) {
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      if (!(await tx.ingredient.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Ingredient not found');
      return tx.ingredient.update({ where: { id }, data: dto });
    });
  }

  // ───────────── Recipes ─────────────

  @Get('menu/items/:id/recipe')
  recipe(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await itemExists(tx, id);
      const lines = await tx.recipeLine.findMany({ where: { menuItemId: id }, include: { ingredient: { select: { name: true, unit: true } } } });
      return lines.map((l) => ({ ingredientId: l.ingredientId, name: l.ingredient.name, unit: l.ingredient.unit, quantity: num(l.quantity) }));
    });
  }

  @Put('menu/items/:id/recipe')
  setRecipe(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(RecipeDto)) dto: z.infer<typeof RecipeDto>) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await itemExists(tx, id);
      const ids = dto.lines.map((l) => l.ingredientId);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('Each ingredient once per recipe');
      if (ids.length && (await tx.ingredient.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown ingredient');
      await tx.recipeLine.deleteMany({ where: { menuItemId: id } });
      if (dto.lines.length) {
        await tx.recipeLine.createMany({
          data: dto.lines.map((l) => ({ organizationId: orgId, menuItemId: id, ingredientId: l.ingredientId, quantity: round3(l.quantity) })),
        });
      }
      await this.audit.log(tx, user, { action: 'inventory.recipe_set', entity: 'menu_item', entityId: id, data: dto });
      return { menuItemId: id, lines: dto.lines.length };
    });
  }

  // ───────────── Branch stock ─────────────

  @Get('branches/:branchId/stock')
  stock(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await branchExists(tx, branchId);
      const [ingredients, stocks] = await Promise.all([
        tx.ingredient.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
        tx.branchStock.findMany({ where: { branchId } }),
      ]);
      const byId = new Map(stocks.map((s) => [s.ingredientId, s]));
      const rows = ingredients.map((i) => {
        const s = byId.get(i.id);
        const quantity = num(s?.quantity);
        const lowStockLevel = num(s?.lowStockLevel);
        return { ingredientId: i.id, name: i.name, unit: i.unit, quantity, lowStockLevel, low: lowStockLevel > 0 ? quantity <= lowStockLevel : quantity < 0 };
      });
      return { items: rows, lowCount: rows.filter((r) => r.low).length };
    });
  }

  @Put('branches/:branchId/stock/:ingredientId')
  setLowLevel(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('ingredientId', ParseUUIDPipe) ingredientId: string,
    @Body(new ZodPipe(LowLevelDto)) dto: z.infer<typeof LowLevelDto>,
  ) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await branchExists(tx, branchId);
      if (!(await tx.ingredient.findUnique({ where: { id: ingredientId }, select: { id: true } }))) throw new NotFoundException('Ingredient not found');
      const row = await tx.branchStock.upsert({
        where: { branchId_ingredientId: { branchId, ingredientId } },
        create: { organizationId: orgId, branchId, ingredientId, lowStockLevel: round3(dto.lowStockLevel) },
        update: { lowStockLevel: round3(dto.lowStockLevel) },
      });
      return { ...row, quantity: num(row.quantity), lowStockLevel: num(row.lowStockLevel) };
    });
  }

  /** Purchase (in), waste (out) or a signed adjustment. Purchases can also be booked as an expense. */
  @Post('branches/:branchId/stock/movements')
  move(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string, @Body(new ZodPipe(MovementDto)) dto: MovementDto) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await branchExists(tx, branchId);
      const ing = await tx.ingredient.findUnique({ where: { id: dto.ingredientId } });
      if (!ing) throw new NotFoundException('Ingredient not found');
      const signed = dto.type === 'WASTE' ? -dto.quantity : dto.quantity;
      const totalCost = dto.unitCost !== undefined ? Math.round(dto.unitCost * dto.quantity) : null;
      const movement = await this.inventory.applyMovement(tx, {
        organizationId: orgId,
        branchId,
        ingredientId: ing.id,
        type: dto.type,
        quantity: signed,
        unitCost: dto.unitCost ?? null,
        totalCost,
        note: dto.note ?? null,
        createdById: user.id,
      });
      let expenseId: string | null = null;
      if (dto.recordExpense && totalCost && totalCost > 0) {
        const expense = await tx.expense.create({
          data: {
            organizationId: orgId,
            branchId,
            category: 'INGREDIENTS',
            amount: totalCost,
            spentOn: new Date(`${businessDay()}T00:00:00Z`),
            note: `Stock purchase: ${round3(dto.quantity)} ${ing.unit} ${ing.name}${dto.note ? ` (${dto.note})` : ''}`,
            createdById: user.id,
          },
        });
        expenseId = expense.id;
      }
      await this.audit.log(tx, user, {
        action: `inventory.${dto.type.toLowerCase()}`,
        entity: 'ingredient',
        entityId: ing.id,
        branchId,
        data: { quantity: signed, unitCost: dto.unitCost ?? null, expenseId },
      });
      return { ...movement, quantity: num(movement.quantity), expenseId };
    });
  }

  /** Physical stock count: records the difference to each counted quantity as an adjustment. */
  @Post('branches/:branchId/stock/count')
  count(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string, @Body(new ZodPipe(CountDto)) dto: z.infer<typeof CountDto>) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await branchExists(tx, branchId);
      const ids = dto.counts.map((c) => c.ingredientId);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('Each ingredient once per count');
      if ((await tx.ingredient.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown ingredient');
      const current = new Map((await tx.branchStock.findMany({ where: { branchId, ingredientId: { in: ids } } })).map((s) => [s.ingredientId, num(s.quantity)]));
      let adjusted = 0;
      for (const c of dto.counts) {
        const diff = round3(round3(c.quantity) - (current.get(c.ingredientId) ?? 0));
        if (diff === 0) continue;
        await this.inventory.applyMovement(tx, {
          organizationId: orgId,
          branchId,
          ingredientId: c.ingredientId,
          type: 'ADJUSTMENT',
          quantity: diff,
          note: dto.note ?? 'Stock count',
          createdById: user.id,
        });
        adjusted++;
      }
      await this.audit.log(tx, user, { action: 'inventory.count', entity: 'branch', entityId: branchId, branchId, data: { counted: dto.counts.length, adjusted } });
      return { counted: dto.counts.length, adjusted };
    });
  }

  @Get('branches/:branchId/stock/movements')
  movements(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string, @Query(new ZodPipe(MovementQuery)) q: z.infer<typeof MovementQuery>) {
    assertBranchAccess(user, branchId);
    const range = resolveRange(q);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const rows = await tx.stockMovement.findMany({
        where: { branchId, createdAt: { gte: range.start, lt: range.end }, ...(q.ingredientId ? { ingredientId: q.ingredientId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 500,
        include: { ingredient: { select: { name: true, unit: true } } },
      });
      return rows.map((r) => ({ ...r, quantity: num(r.quantity) }));
    });
  }
}

async function branchExists(tx: TenantTx, id: string): Promise<void> {
  if (!(await tx.branch.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Branch not found');
}
async function itemExists(tx: TenantTx, id: string): Promise<void> {
  if (!(await tx.menuItem.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Menu item not found');
}
