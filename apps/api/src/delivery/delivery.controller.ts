import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';

const NEXT: Record<string, string[]> = {
  PENDING: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'PENDING'],
  DELIVERED: [],
};

const DeliveryDto = z
  .object({
    status: z.enum(['PENDING', 'OUT_FOR_DELIVERY', 'DELIVERED']).optional(),
    riderName: z.string().trim().min(2).max(60).optional(),
  })
  .refine((d) => d.status || d.riderName, 'Nothing to update');

const LookupQuery = z.object({ phone: z.string().trim().regex(/^(\+92|0)3\d{9}$/, 'Use a number like 03001234567') });

@Controller()
export class DeliveryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
  ) {}

  /** Delivery board: everything not yet both delivered and paid. */
  @Get('branches/:branchId/deliveries')
  @RequirePermissions('orders.create')
  board(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), (tx) =>
      tx.order.findMany({
        where: {
          branchId,
          type: 'DELIVERY',
          status: { not: 'CANCELLED' },
          OR: [{ deliveryStatus: { not: 'DELIVERED' } }, { status: { not: 'PAID' } }],
        },
        orderBy: { createdAt: 'asc' },
        take: 200,
        select: {
          id: true,
          orderNumber: true,
          status: true,
          deliveryStatus: true,
          riderName: true,
          customerName: true,
          customerPhone: true,
          deliveryAddress: true,
          total: true,
          createdAt: true,
          items: { where: { kitchenStatus: { not: 'VOID' } }, select: { name: true, quantity: true, kitchenStatus: true } },
        },
      }),
    );
  }

  @Patch('orders/:id/delivery')
  @RequirePermissions('orders.create')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(DeliveryDto)) dto: z.infer<typeof DeliveryDto>) {
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const order = await this.orders.load(tx, user, id);
      if (order.type !== 'DELIVERY') throw new BadRequestException('Not a delivery order');
      if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');
      const current = order.deliveryStatus ?? 'PENDING';
      if (dto.status && dto.status !== current && !NEXT[current]!.includes(dto.status)) {
        throw new BadRequestException(`Cannot move delivery from ${current} to ${dto.status}`);
      }
      if (dto.status === 'OUT_FOR_DELIVERY' && !(dto.riderName ?? order.riderName)) {
        throw new BadRequestException('Enter the rider name before dispatch');
      }
      await tx.order.update({ where: { id }, data: { deliveryStatus: dto.status, riderName: dto.riderName } });
      await this.audit.log(tx, user, { action: 'order.delivery_update', entity: 'order', entityId: id, branchId: order.branchId, data: dto });
      const detail = await this.orders.detail(tx, id);
      this.orders.emit(user.organizationId!, order.branchId, 'order.updated', detail);
      return detail;
    });
  }

  /** Repeat customer: fill name and address from their last delivery at this restaurant. */
  @Get('branches/:branchId/customers/lookup')
  @RequirePermissions('orders.create')
  lookup(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string, @Query(new ZodPipe(LookupQuery)) q: z.infer<typeof LookupQuery>) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      const [last, count] = await Promise.all([
        tx.order.findFirst({
          where: { customerPhone: q.phone, status: { not: 'CANCELLED' } },
          orderBy: { createdAt: 'desc' },
          select: { customerName: true, deliveryAddress: true, createdAt: true },
        }),
        tx.order.count({ where: { customerPhone: q.phone, status: 'PAID' } }),
      ]);
      return last ? { found: true, name: last.customerName, address: last.deliveryAddress, lastOrderAt: last.createdAt, paidOrders: count } : { found: false };
    });
  }
}
