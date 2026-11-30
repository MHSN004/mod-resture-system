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
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { RupeesToPaisa } from '../common/money-input';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService, type TenantTx } from '../prisma/prisma.service';
import { MenuService } from './menu.service';

const Name = z.string().trim().min(1).max(100);
const Sort = z.number().int().min(0).max(10_000);

const CategoryDto = z.object({ name: Name, sortOrder: Sort.default(0), isActive: z.boolean().default(true) });
const UpdateCategoryDto = CategoryDto.partial();

const ItemDto = z.object({
  categoryId: z.string().uuid(),
  name: Name,
  description: z.string().trim().max(500).optional(),
  imageUrl: z.string().url().max(500).optional(),
  price: RupeesToPaisa, // rupees in, paisa stored
  sortOrder: Sort.default(0),
  isActive: z.boolean().default(true),
  modifierGroupIds: z.array(z.string().uuid()).max(20).default([]),
});
const UpdateItemDto = ItemDto.partial();

const OptionDto = z.object({ name: Name, priceDelta: RupeesToPaisa.default(0), sortOrder: Sort.default(0), isActive: z.boolean().default(true) });
const GroupDto = z
  .object({
    name: Name,
    minSelect: z.number().int().min(0).max(20).default(0),
    maxSelect: z.number().int().min(1).max(20).default(1),
    options: z.array(OptionDto).min(1).max(50),
  })
  .refine((g) => g.minSelect <= g.maxSelect, 'minSelect cannot exceed maxSelect');
const UpdateGroupDto = z
  .object({ name: Name.optional(), minSelect: z.number().int().min(0).max(20).optional(), maxSelect: z.number().int().min(1).max(20).optional() });
const UpdateOptionDto = OptionDto.partial();

const BranchItemDto = z.object({
  isAvailable: z.boolean().optional(),
  priceOverride: RupeesToPaisa.nullable().optional(), // null = back to the base price
});

/** The organization menu is edited by the owner; managers set per-branch availability and prices. */
function assertOwner(user: AuthUser): void {
  if (user.role !== 'OWNER') throw new ForbiddenException('Only the owner can edit the main menu');
}

@Controller()
export class MenuController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly menu: MenuService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── Organization menu (management view, includes inactive) ─────────────

  @Get('menu')
  @RequirePermissions('menu.manage')
  full(@CurrentUser() user: AuthUser) {
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const [categories, modifierGroups] = await Promise.all([
        tx.menuCategory.findMany({
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: {
            items: {
              orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
              include: { modifierGroups: { select: { modifierGroupId: true } } },
            },
          },
        }),
        tx.modifierGroup.findMany({
          orderBy: { name: 'asc' },
          include: { options: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
        }),
      ]);
      return {
        categories: categories.map((c) => ({
          ...c,
          items: c.items.map(({ modifierGroups: mg, ...item }) => ({ ...item, modifierGroupIds: mg.map((m) => m.modifierGroupId) })),
        })),
        modifierGroups,
      };
    });
  }

  @Post('menu/categories')
  @RequirePermissions('menu.manage')
  createCategory(@CurrentUser() user: AuthUser, @Body(new ZodPipe(CategoryDto)) dto: z.infer<typeof CategoryDto>) {
    assertOwner(user);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const cat = await tx.menuCategory.create({ data: { ...dto, organizationId: orgId } });
      await this.audit.log(tx, user, { action: 'menu.category_create', entity: 'menu_category', entityId: cat.id, data: dto });
      return cat;
    });
  }

  @Patch('menu/categories/:id')
  @RequirePermissions('menu.manage')
  updateCategory(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateCategoryDto)) dto: z.infer<typeof UpdateCategoryDto>,
  ) {
    assertOwner(user);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await mustExist(tx.menuCategory.findUnique({ where: { id }, select: { id: true } }), 'Category');
      const cat = await tx.menuCategory.update({ where: { id }, data: dto });
      await this.audit.log(tx, user, { action: 'menu.category_update', entity: 'menu_category', entityId: id, data: dto });
      return cat;
    });
  }

  @Delete('menu/categories/:id')
  @RequirePermissions('menu.manage')
  @HttpCode(204)
  async deleteCategory(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    assertOwner(user);
    await this.prisma.withTenant(orgOf(user), async (tx) => {
      await mustExist(tx.menuCategory.findUnique({ where: { id }, select: { id: true } }), 'Category');
      if (await tx.menuItem.count({ where: { categoryId: id } })) {
        throw new BadRequestException('Move or delete the items in this category first');
      }
      await tx.menuCategory.delete({ where: { id } });
      await this.audit.log(tx, user, { action: 'menu.category_delete', entity: 'menu_category', entityId: id });
    });
  }

  @Post('menu/items')
  @RequirePermissions('menu.manage')
  createItem(@CurrentUser() user: AuthUser, @Body(new ZodPipe(ItemDto)) dto: z.infer<typeof ItemDto>) {
    assertOwner(user);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const { modifierGroupIds, price, ...rest } = dto;
      await assertGroups(tx, modifierGroupIds);
      const item = await tx.menuItem.create({
        data: {
          ...rest,
          basePrice: price,
          organizationId: orgId,
          modifierGroups: {
            create: modifierGroupIds.map((modifierGroupId, sortOrder) => ({ modifierGroupId, sortOrder, organizationId: orgId })),
          },
        },
      });
      await this.audit.log(tx, user, { action: 'menu.item_create', entity: 'menu_item', entityId: item.id, data: dto });
      return { ...item, modifierGroupIds };
    });
  }

  @Patch('menu/items/:id')
  @RequirePermissions('menu.manage')
  updateItem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateItemDto)) dto: z.infer<typeof UpdateItemDto>,
  ) {
    assertOwner(user);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await mustExist(tx.menuItem.findUnique({ where: { id }, select: { id: true } }), 'Menu item');
      const { modifierGroupIds, price, ...rest } = dto;
      if (modifierGroupIds) {
        await assertGroups(tx, modifierGroupIds);
        await tx.menuItemModifierGroup.deleteMany({ where: { menuItemId: id } });
        await tx.menuItemModifierGroup.createMany({
          data: modifierGroupIds.map((modifierGroupId, sortOrder) => ({ menuItemId: id, modifierGroupId, sortOrder, organizationId: orgId })),
        });
      }
      const item = await tx.menuItem.update({
        where: { id },
        data: { ...rest, ...(price !== undefined ? { basePrice: price } : {}) },
        include: { modifierGroups: { select: { modifierGroupId: true } } },
      });
      await this.audit.log(tx, user, { action: 'menu.item_update', entity: 'menu_item', entityId: id, data: dto });
      const { modifierGroups, ...plain } = item;
      return { ...plain, modifierGroupIds: modifierGroups.map((m) => m.modifierGroupId) };
    });
  }

  /** Past orders keep their own name/price snapshot, so deleting an item never changes history. */
  @Delete('menu/items/:id')
  @RequirePermissions('menu.manage')
  @HttpCode(204)
  async deleteItem(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    assertOwner(user);
    await this.prisma.withTenant(orgOf(user), async (tx) => {
      await mustExist(tx.menuItem.findUnique({ where: { id }, select: { id: true } }), 'Menu item');
      await tx.menuItem.delete({ where: { id } });
      await this.audit.log(tx, user, { action: 'menu.item_delete', entity: 'menu_item', entityId: id });
    });
  }

  @Post('menu/modifier-groups')
  @RequirePermissions('menu.manage')
  createGroup(@CurrentUser() user: AuthUser, @Body(new ZodPipe(GroupDto)) dto: z.infer<typeof GroupDto>) {
    assertOwner(user);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const { options, ...rest } = dto;
      const group = await tx.modifierGroup.create({
        data: { ...rest, organizationId: orgId, options: { create: options.map((o) => ({ ...o, organizationId: orgId })) } },
        include: { options: true },
      });
      await this.audit.log(tx, user, { action: 'menu.modifier_group_create', entity: 'modifier_group', entityId: group.id, data: dto });
      return group;
    });
  }

  @Patch('menu/modifier-groups/:id')
  @RequirePermissions('menu.manage')
  updateGroup(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateGroupDto)) dto: z.infer<typeof UpdateGroupDto>,
  ) {
    assertOwner(user);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const current = await mustExist(tx.modifierGroup.findUnique({ where: { id } }), 'Modifier group');
      const min = dto.minSelect ?? current.minSelect;
      const max = dto.maxSelect ?? current.maxSelect;
      if (min > max) throw new BadRequestException('minSelect cannot exceed maxSelect');
      const group = await tx.modifierGroup.update({ where: { id }, data: dto, include: { options: true } });
      await this.audit.log(tx, user, { action: 'menu.modifier_group_update', entity: 'modifier_group', entityId: id, data: dto });
      return group;
    });
  }

  @Delete('menu/modifier-groups/:id')
  @RequirePermissions('menu.manage')
  @HttpCode(204)
  async deleteGroup(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    assertOwner(user);
    await this.prisma.withTenant(orgOf(user), async (tx) => {
      await mustExist(tx.modifierGroup.findUnique({ where: { id }, select: { id: true } }), 'Modifier group');
      await tx.modifierGroup.delete({ where: { id } });
      await this.audit.log(tx, user, { action: 'menu.modifier_group_delete', entity: 'modifier_group', entityId: id });
    });
  }

  @Post('menu/modifier-groups/:id/options')
  @RequirePermissions('menu.manage')
  addOption(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(OptionDto)) dto: z.infer<typeof OptionDto>,
  ) {
    assertOwner(user);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await mustExist(tx.modifierGroup.findUnique({ where: { id }, select: { id: true } }), 'Modifier group');
      return tx.modifierOption.create({ data: { ...dto, modifierGroupId: id, organizationId: orgId } });
    });
  }

  @Patch('menu/modifier-options/:id')
  @RequirePermissions('menu.manage')
  updateOption(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateOptionDto)) dto: z.infer<typeof UpdateOptionDto>,
  ) {
    assertOwner(user);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await mustExist(tx.modifierOption.findUnique({ where: { id }, select: { id: true } }), 'Option');
      return tx.modifierOption.update({ where: { id }, data: dto });
    });
  }

  // ───────────── Branch menu ─────────────

  /** What this branch sells, with its prices and availability (POS, waiter, QR menu). */
  @Get('branches/:branchId/menu')
  branchMenu(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await mustExist(tx.branch.findUnique({ where: { id: branchId }, select: { id: true } }), 'Branch');
      return this.menu.branchMenu(tx, branchId);
    });
  }

  @Put('branches/:branchId/menu/:itemId')
  @RequirePermissions('menu.manage')
  setBranchItem(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodPipe(BranchItemDto)) dto: z.infer<typeof BranchItemDto>,
  ) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await mustExist(tx.branch.findUnique({ where: { id: branchId }, select: { id: true } }), 'Branch');
      await mustExist(tx.menuItem.findUnique({ where: { id: itemId }, select: { id: true } }), 'Menu item');
      const row = await tx.branchMenuItem.upsert({
        where: { branchId_menuItemId: { branchId, menuItemId: itemId } },
        create: { organizationId: orgId, branchId, menuItemId: itemId, isAvailable: dto.isAvailable ?? true, priceOverride: dto.priceOverride ?? null },
        update: { isAvailable: dto.isAvailable, priceOverride: dto.priceOverride },
      });
      await this.audit.log(tx, user, { action: 'menu.branch_item_update', entity: 'menu_item', entityId: itemId, branchId, data: dto });
      return row;
    });
  }
}

async function mustExist<T>(p: Promise<T | null>, what: string): Promise<T> {
  const v = await p;
  if (!v) throw new NotFoundException(`${what} not found`);
  return v;
}

async function assertGroups(tx: TenantTx, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length !== ids.length) throw new BadRequestException('Duplicate modifier group');
  if (unique.length && (await tx.modifierGroup.count({ where: { id: { in: unique } } })) !== unique.length) {
    throw new BadRequestException('Unknown modifier group');
  }
}
