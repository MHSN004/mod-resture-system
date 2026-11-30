import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ACTIVE_ORDER_STATUSES, type OrderStatus } from '@mrs/shared-types';
import { z } from 'zod';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequireActiveSubscription, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import {
  AddItemsDto,
  CreateOrderDto,
  KitchenStatusDto,
  OrderListQuery,
  ReasonDto,
  UpdateOrderDto,
} from './dto';
import { OrdersService } from './orders.service';

const BumpDto = z.object({ status: z.enum(['PREPARING', 'READY', 'SERVED']) });

@Controller()
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  @Post('branches/:branchId/orders')
  @RequirePermissions('orders.create')
  @RequireActiveSubscription()
  create(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body(new ZodPipe(CreateOrderDto)) dto: CreateOrderDto,
  ) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, (tx) => this.orders.create(tx, orgId, branchId, dto, { kind: 'staff', user }));
  }

  @Get('branches/:branchId/orders')
  list(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Query(new ZodPipe(OrderListQuery)) q: OrderListQuery,
  ) {
    assertBranchAccess(user, branchId);
    const status =
      q.status === 'active' ? { in: [...ACTIVE_ORDER_STATUSES] as OrderStatus[] } : q.status ? { equals: q.status } : undefined;
    return this.prisma.withTenant(orgOf(user), (tx) =>
      tx.order.findMany({
        where: {
          branchId,
          ...(status ? { status } : {}),
          ...(q.type ? { type: q.type } : {}),
          ...(q.date ? { businessDate: new Date(`${q.date}T00:00:00Z`) } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: q.limit,
        include: {
          table: { select: { id: true, label: true } },
          _count: { select: { items: { where: { kitchenStatus: { not: 'VOID' } } } } },
          items: { where: { needsApproval: true, kitchenStatus: { not: 'VOID' } }, select: { id: true } },
        },
      }).then((rows) =>
        rows.map(({ items, _count, ...o }) => ({ ...o, itemCount: _count.items, pendingApproval: items.length })),
      ),
    );
  }

  @Get('branches/:branchId/kitchen')
  @RequirePermissions('orders.kitchen')
  kitchen(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.kitchenQueue(tx, branchId));
  }

  @Get('orders/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.load(tx, user, id));
  }

  @Patch('orders/:id')
  @RequirePermissions('orders.create')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(UpdateOrderDto)) dto: UpdateOrderDto) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.update(tx, user, id, dto));
  }

  @Post('orders/:id/items')
  @RequirePermissions('orders.create')
  addItems(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(AddItemsDto)) dto: AddItemsDto) {
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      const order = await this.orders.load(tx, user, id);
      return this.orders.addItems(tx, orgId, order, dto, { kind: 'staff', user });
    });
  }

  @Post('orders/:id/accept')
  @RequirePermissions('orders.create')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.accept(tx, user, id));
  }

  /** Permission is checked inside: kitchen roles prepare, floor roles serve. */
  @Patch('orders/:id/items/:itemId/status')
  itemStatus(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodPipe(KitchenStatusDto)) dto: KitchenStatusDto,
  ) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.setKitchenStatus(tx, user, id, itemId, dto.status));
  }

  @Post('orders/:id/bump')
  @HttpCode(200)
  bump(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(BumpDto)) dto: z.infer<typeof BumpDto>) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.bumpOrder(tx, user, id, dto.status));
  }

  @Post('orders/:id/items/:itemId/void')
  @RequirePermissions('orders.cancel')
  @HttpCode(200)
  voidItem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodPipe(ReasonDto)) dto: ReasonDto,
  ) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.voidItem(tx, user, id, itemId, dto.reason));
  }

  @Post('orders/:id/cancel')
  @RequirePermissions('orders.cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ReasonDto)) dto: ReasonDto) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.orders.cancel(tx, user, id, dto.reason));
  }

  /** Waiters reject a customer's QR item they cannot serve. Same as void, allowed for floor staff on unapproved items. */
  @Post('orders/:id/items/:itemId/reject')
  @RequirePermissions('orders.create')
  @HttpCode(200)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const order = await this.orders.load(tx, user, id);
      const item = order.items.find((i) => i.id === itemId && i.needsApproval && i.kitchenStatus !== 'VOID');
      if (!item) throw new NotFoundException('No pending QR item with that id');
      return this.orders.voidItem(tx, user, id, itemId, 'Rejected customer QR item');
    });
  }
}
