import { Body, Controller, ForbiddenException, Get, HttpException, HttpStatus, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ACTIVE_ORDER_STATUSES, type OrderStatus } from '@mrs/shared-types';
import type { Request } from 'express';
import { isSubscriptionActive } from '../common/access';
import { env } from '../config/env';
import { Public } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { MenuService } from '../menu/menu.service';
import { PublicOrderDto } from '../orders/dto';
import { OrdersService, type OrderDetail } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';

const ACTIVE = [...ACTIVE_ORDER_STATUSES] as OrderStatus[];
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * Customer QR ordering. No login: the table's secret QR token identifies restaurant, branch and table.
 * Customer orders and added items wait for staff approval before reaching the kitchen.
 */
@Controller('public/t/:token')
@Public()
@Throttle({ default: { limit: () => Math.max(60, env().QR_ORDER_RATE_LIMIT), ttl: 60_000 } })
export class PublicController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly menu: MenuService,
    private readonly orders: OrdersService,
  ) {}

  @Get()
  async view(@Param('token') token: string) {
    const table = await this.resolve(token);
    return this.prisma.withTenant(table.organizationId, async (tx) => {
      const [menu, order] = await Promise.all([
        this.menu.branchMenu(tx, table.branchId, { onlyAvailable: true }),
        tx.order.findFirst({ where: { tableId: table.id, status: { in: ACTIVE } }, include: { items: { include: { modifiers: true } } } }),
      ]);
      return {
        restaurant: { name: table.branch.organization.name },
        branch: {
          name: table.branch.name,
          city: table.branch.city,
          taxBps: table.branch.taxBps,
          serviceChargeBps: table.branch.serviceChargeBps,
        },
        table: { label: table.label },
        ordering: table.orderingOpen,
        menu,
        order: order ? customerView(order) : null,
      };
    });
  }

  @Post('orders')
  @Throttle({ default: { limit: () => env().QR_ORDER_RATE_LIMIT, ttl: 60_000 } })
  async order(@Param('token') token: string, @Body(new ZodPipe(PublicOrderDto)) dto: PublicOrderDto, @Req() req: Request) {
    const table = await this.resolve(token);
    if (!table.orderingOpen) {
      throw new HttpException({ statusCode: 503, message: 'Online ordering is not available right now. Please ask a waiter.' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    const orgId = table.organizationId;
    const actor = { kind: 'customer' as const, ip: req.ip };
    const detail = await this.prisma.withTenant(orgId, async (tx) => {
      const open = await tx.order.findFirst({ where: { tableId: table.id, status: { in: ACTIVE } }, select: { id: true, branchId: true, status: true } });
      if (open) return this.orders.addItems(tx, orgId, open, { items: dto.items }, actor);
      return this.orders.create(
        tx,
        orgId,
        table.branchId,
        { type: 'DINE_IN', tableId: table.id, customerName: dto.customerName, note: dto.note, deliveryFee: 0, items: dto.items },
        actor,
      );
    });
    return customerView(detail);
  }

  @Get('order')
  async current(@Param('token') token: string) {
    const table = await this.resolve(token);
    const order = await this.prisma.withTenant(table.organizationId, (tx) =>
      tx.order.findFirst({ where: { tableId: table.id, status: { in: ACTIVE } }, include: { items: { include: { modifiers: true } } } }),
    );
    return order ? customerView(order) : null;
  }

  private async resolve(token: string) {
    if (!TOKEN_RE.test(token)) throw new NotFoundException('Table not found');
    const table = await this.prisma.diningTable.findUnique({
      where: { qrToken: token },
      include: { branch: { include: { organization: { include: { subscription: true } } } } },
    });
    if (!table || !table.isActive || !table.branch.isActive) throw new NotFoundException('Table not found');
    const org = table.branch.organization;
    if (org.status !== 'ACTIVE') throw new ForbiddenException('This restaurant is not taking orders');
    return {
      ...table,
      orderingOpen: table.status !== 'OUT_OF_SERVICE' && isSubscriptionActive(org.subscription),
    };
  }
}

/** Only what a customer should see: no staff names, ids of other records or internal notes. */
function customerView(order: Pick<OrderDetail, 'id' | 'orderNumber' | 'status' | 'subtotal' | 'discount' | 'serviceCharge' | 'tax' | 'total'> & {
  items: { id: string; name: string; quantity: number; unitPrice: number; lineTotal: number; kitchenStatus: string; needsApproval: boolean; note: string | null; modifiers: { groupName: string; optionName: string }[] }[];
}) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    subtotal: order.subtotal,
    discount: order.discount,
    serviceCharge: order.serviceCharge,
    tax: order.tax,
    total: order.total,
    items: order.items
      .filter((i) => i.kitchenStatus !== 'VOID')
      .map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal,
        note: i.note,
        status: i.needsApproval ? 'WAITING_APPROVAL' : i.kitchenStatus,
        modifiers: i.modifiers.map((m) => `${m.groupName}: ${m.optionName}`),
      })),
  };
}
