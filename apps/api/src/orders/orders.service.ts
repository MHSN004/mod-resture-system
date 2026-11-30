import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ACTIVE_ORDER_STATUSES,
  businessDay,
  can,
  computeBill,
  KITCHEN_TRANSITIONS,
  type KitchenStatus,
  type OrderStatus,
} from '@mrs/shared-types';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { EventsService, type BranchEventType } from '../events/events.service';
import type { TenantTx } from '../prisma/prisma.service';
import type { AddItemsDto, CreateOrderDto, OrderLine, UpdateOrderDto } from './dto';

const ACTIVE = [...ACTIVE_ORDER_STATUSES] as OrderStatus[];

export const ORDER_DETAIL_INCLUDE = {
  items: { orderBy: { createdAt: 'asc' }, include: { modifiers: true } },
  table: { select: { id: true, label: true } },
  payments: { orderBy: { createdAt: 'asc' } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.OrderInclude;

export type OrderDetail = Prisma.OrderGetPayload<{ include: typeof ORDER_DETAIL_INCLUDE }>;

interface PricedLine {
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  note: string | null;
  modifiers: { groupName: string; optionName: string; priceDelta: number }[];
}

/** Who is acting: a signed-in staff member, or a customer at a table (QR). */
export type Actor = { kind: 'staff'; user: AuthUser } | { kind: 'customer'; ip?: string };

@Injectable()
export class OrdersService {
  constructor(
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  // ───────────── Create / add ─────────────

  async create(tx: TenantTx, orgId: string, branchId: string, dto: CreateOrderDto | QrCreate, actor: Actor): Promise<OrderDetail> {
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw new NotFoundException('Branch not found');
    if (!branch.isActive) throw new BadRequestException('This branch is closed');

    if (dto.tableId) {
      const table = await tx.diningTable.findFirst({ where: { id: dto.tableId, branchId } });
      if (!table || !table.isActive) throw new BadRequestException('Table not found in this branch');
      if (table.status === 'OUT_OF_SERVICE') throw new BadRequestException('Table is out of service');
      const open = await tx.order.findFirst({ where: { tableId: table.id, status: { in: ACTIVE } }, select: { id: true, orderNumber: true } });
      if (open) {
        throw new ConflictException({ code: 'TABLE_BUSY', message: `Table already has open order #${open.orderNumber}`, orderId: open.id });
      }
    }

    const isCustomer = actor.kind === 'customer';
    const lines = await this.priceLines(tx, branchId, dto.items);
    const day = businessDay();
    const orderNumber = await this.nextOrderNumber(tx, orgId, branchId, day);
    const isDelivery = dto.type === 'DELIVERY';

    const order = await tx.order.create({
      data: {
        organizationId: orgId,
        branchId,
        businessDate: new Date(`${day}T00:00:00Z`),
        orderNumber,
        type: dto.type,
        source: isCustomer ? 'QR' : (dto as CreateOrderDto).source,
        status: isCustomer ? 'OPEN' : 'IN_KITCHEN',
        tableId: dto.tableId ?? null,
        customerName: dto.customerName ?? null,
        customerPhone: dto.customerPhone ?? null,
        guests: dto.guests ?? null,
        note: dto.note ?? null,
        taxBps: branch.taxBps,
        serviceChargeBps: dto.type === 'DINE_IN' ? branch.serviceChargeBps : 0,
        deliveryFee: isDelivery ? dto.deliveryFee : 0,
        total: isDelivery ? dto.deliveryFee : 0, // keeps the total CHECK true until items are priced
        deliveryAddress: isDelivery ? (dto.deliveryAddress ?? null) : null,
        deliveryStatus: isDelivery ? 'PENDING' : null,
        createdById: actor.kind === 'staff' ? actor.user.id : null,
        acceptedAt: isCustomer ? null : new Date(),
      },
    });
    await this.insertLines(tx, orgId, order.id, lines, isCustomer);
    if (dto.tableId) await tx.diningTable.update({ where: { id: dto.tableId }, data: { status: 'OCCUPIED' } });

    const detail = await this.recompute(tx, order.id);
    await this.log(tx, actor, orgId, { action: 'order.create', entityId: order.id, branchId, data: { orderNumber, type: dto.type, items: lines.length } });
    this.emit(orgId, branchId, isCustomer ? 'qr.pending' : 'order.created', detail);
    return detail;
  }

  async addItems(tx: TenantTx, orgId: string, order: { id: string; branchId: string; status: OrderStatus }, dto: AddItemsDto, actor: Actor): Promise<OrderDetail> {
    if (!ACTIVE.includes(order.status)) throw new BadRequestException('Order is closed; start a new order');
    const isCustomer = actor.kind === 'customer';
    const lines = await this.priceLines(tx, order.branchId, dto.items);
    await this.insertLines(tx, orgId, order.id, lines, isCustomer);
    const detail = await this.recompute(tx, order.id);
    await this.log(tx, actor, orgId, { action: 'order.add_items', entityId: order.id, branchId: order.branchId, data: { items: lines.length } });
    this.emit(orgId, order.branchId, isCustomer ? 'qr.pending' : 'order.updated', detail);
    return detail;
  }

  // ───────────── Staff actions ─────────────

  /** Staff approves a customer's QR order or the QR items added to an order. */
  async accept(tx: TenantTx, user: AuthUser, orderId: string): Promise<OrderDetail> {
    const order = await this.load(tx, user, orderId);
    if (!ACTIVE.includes(order.status)) throw new BadRequestException('Order is closed');
    const pending = await tx.orderItem.updateMany({ where: { orderId, needsApproval: true, kitchenStatus: { not: 'VOID' } }, data: { needsApproval: false } });
    if (order.status === 'OPEN') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'IN_KITCHEN', acceptedAt: new Date() } });
    } else if (pending.count === 0) {
      throw new BadRequestException('Nothing waiting for approval');
    }
    const detail = await this.recompute(tx, orderId);
    await this.log(tx, { kind: 'staff', user }, user.organizationId!, { action: 'order.accept', entityId: orderId, branchId: order.branchId, data: { items: pending.count } });
    this.emit(user.organizationId!, order.branchId, 'order.updated', detail);
    return detail;
  }

  async update(tx: TenantTx, user: AuthUser, orderId: string, dto: UpdateOrderDto): Promise<OrderDetail> {
    const order = await this.load(tx, user, orderId);
    if (!ACTIVE.includes(order.status)) throw new BadRequestException('Order is closed');
    let tableChange: { from: string | null; to: string } | null = null;
    if (dto.tableId && dto.tableId !== order.tableId) {
      if (order.type !== 'DINE_IN') throw new BadRequestException('Only dine-in orders use a table');
      const table = await tx.diningTable.findFirst({ where: { id: dto.tableId, branchId: order.branchId, isActive: true } });
      if (!table || table.status === 'OUT_OF_SERVICE') throw new BadRequestException('Table not available');
      tableChange = { from: order.tableId, to: table.id };
    }
    await tx.order.update({
      where: { id: orderId },
      data: {
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        guests: dto.guests,
        note: dto.note,
        ...(tableChange ? { tableId: tableChange.to } : {}),
      },
    });
    if (tableChange) {
      await tx.diningTable.update({ where: { id: tableChange.to }, data: { status: 'OCCUPIED' } });
      if (tableChange.from) await this.freeTableIfIdle(tx, tableChange.from);
    }
    const detail = await this.detail(tx, orderId);
    await this.log(tx, { kind: 'staff', user }, user.organizationId!, { action: 'order.update', entityId: orderId, branchId: order.branchId, data: dto });
    this.emit(user.organizationId!, order.branchId, 'order.updated', detail);
    return detail;
  }

  /** Kitchen moves items PENDING → PREPARING → READY; floor staff mark READY → SERVED. */
  async setKitchenStatus(tx: TenantTx, user: AuthUser, orderId: string, itemId: string, status: KitchenStatus): Promise<OrderDetail> {
    const order = await this.load(tx, user, orderId);
    if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');
    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException('Item not found');
    if (item.needsApproval) throw new BadRequestException('Approve this item first');
    if (!KITCHEN_TRANSITIONS[item.kitchenStatus].includes(status)) {
      throw new BadRequestException(`Cannot move item from ${item.kitchenStatus} to ${status}`);
    }
    const needed = status === 'SERVED' ? 'orders.create' : 'orders.kitchen';
    if (!can(user.role, needed)) throw new ForbiddenException('You do not have permission for this action');

    await tx.orderItem.update({ where: { id: itemId }, data: { kitchenStatus: status } });
    const detail = await this.recompute(tx, orderId);
    this.emit(user.organizationId!, order.branchId, 'kitchen.updated', detail);
    return detail;
  }

  /** Bump a whole ticket: every live item of the order moves to the given status where allowed. */
  async bumpOrder(tx: TenantTx, user: AuthUser, orderId: string, status: KitchenStatus): Promise<OrderDetail> {
    const order = await this.load(tx, user, orderId);
    if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');
    const needed = status === 'SERVED' ? 'orders.create' : 'orders.kitchen';
    if (!can(user.role, needed)) throw new ForbiddenException('You do not have permission for this action');
    const movable = order.items.filter((i) => !i.needsApproval && KITCHEN_TRANSITIONS[i.kitchenStatus].includes(status)).map((i) => i.id);
    if (!movable.length) throw new BadRequestException('No items can move to that status');
    await tx.orderItem.updateMany({ where: { id: { in: movable } }, data: { kitchenStatus: status } });
    const detail = await this.recompute(tx, orderId);
    this.emit(user.organizationId!, order.branchId, 'kitchen.updated', detail);
    return detail;
  }

  async voidItem(tx: TenantTx, user: AuthUser, orderId: string, itemId: string, reason: string): Promise<OrderDetail> {
    const order = await this.load(tx, user, orderId);
    if (!ACTIVE.includes(order.status)) throw new BadRequestException('Order is closed');
    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException('Item not found');
    if (item.kitchenStatus === 'VOID') throw new BadRequestException('Item already removed');
    await tx.orderItem.update({ where: { id: itemId }, data: { kitchenStatus: 'VOID', voidReason: reason } });
    const detail = await this.recompute(tx, orderId);
    await this.log(tx, { kind: 'staff', user }, user.organizationId!, {
      action: 'order.void_item',
      entityId: orderId,
      branchId: order.branchId,
      data: { itemId, name: item.name, quantity: item.quantity, lineTotal: item.lineTotal, reason },
    });
    this.emit(user.organizationId!, order.branchId, 'order.updated', detail);
    return detail;
  }

  async cancel(tx: TenantTx, user: AuthUser, orderId: string, reason: string): Promise<OrderDetail> {
    const order = await this.load(tx, user, orderId);
    if (!ACTIVE.includes(order.status)) throw new BadRequestException('Order is already closed');
    const received = order.payments.reduce((sum, p) => sum + (p.isRefund ? -p.amount : p.amount), 0);
    if (received > 0) throw new BadRequestException('This order has payments; refund them before cancelling');
    await tx.order.update({ where: { id: orderId }, data: { status: 'CANCELLED', cancelReason: reason, cancelledAt: new Date() } });
    if (order.tableId) await this.freeTableIfIdle(tx, order.tableId);
    const detail = await this.detail(tx, orderId);
    await this.log(tx, { kind: 'staff', user }, user.organizationId!, { action: 'order.cancel', entityId: orderId, branchId: order.branchId, data: { reason, total: order.total } });
    this.emit(user.organizationId!, order.branchId, 'order.cancelled', detail);
    return detail;
  }

  // ───────────── Reads ─────────────

  /** Loads an order the user may act on (RLS limits to the tenant; branch staff to their branches). */
  async load(tx: TenantTx, user: AuthUser, orderId: string): Promise<OrderDetail> {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: ORDER_DETAIL_INCLUDE });
    if (!order) throw new NotFoundException('Order not found');
    assertBranchAccess(user, order.branchId);
    return order;
  }

  detail(tx: TenantTx, orderId: string): Promise<OrderDetail> {
    return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_DETAIL_INCLUDE });
  }

  /** Open kitchen tickets for a branch, oldest first. */
  async kitchenQueue(tx: TenantTx, branchId: string) {
    const orders = await tx.order.findMany({
      where: {
        branchId,
        status: { not: 'CANCELLED' },
        items: { some: { needsApproval: false, kitchenStatus: { in: ['PENDING', 'PREPARING', 'READY'] } } },
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      include: {
        table: { select: { label: true } },
        items: {
          where: { needsApproval: false, kitchenStatus: { in: ['PENDING', 'PREPARING', 'READY'] } },
          orderBy: { createdAt: 'asc' },
          include: { modifiers: true },
        },
      },
    });
    return orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      type: o.type,
      status: o.status,
      table: o.table?.label ?? null,
      note: o.note,
      createdAt: o.createdAt,
      items: o.items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        note: i.note,
        kitchenStatus: i.kitchenStatus,
        modifiers: i.modifiers.map((m) => `${m.groupName}: ${m.optionName}`),
        createdAt: i.createdAt,
      })),
    }));
  }

  // ───────────── Internals ─────────────

  /** Recomputes totals (from billable items) and the derived order status. Paid/cancelled orders are left alone. */
  async recompute(tx: TenantTx, orderId: string, opts: { discount?: number } = {}): Promise<OrderDetail> {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.status === 'PAID' || order.status === 'CANCELLED') return this.detail(tx, orderId);

    // All money columns are written in one UPDATE so the database total CHECK always holds.
    const billable = order.items.filter((i) => i.kitchenStatus !== 'VOID' && !i.needsApproval);
    const subtotal = billable.reduce((s, i) => s + i.lineTotal, 0);
    const discount = opts.discount ?? order.discount;
    const bill = computeBill(subtotal, Math.min(discount, subtotal), order.serviceChargeBps, order.taxBps, order.deliveryFee);

    let status: OrderStatus = order.status;
    if (order.status !== 'OPEN' && billable.length > 0) {
      if (billable.every((i) => i.kitchenStatus === 'SERVED')) status = 'SERVED';
      else if (billable.every((i) => i.kitchenStatus === 'READY' || i.kitchenStatus === 'SERVED')) status = 'READY';
      else status = 'IN_KITCHEN';
    }

    await tx.order.update({
      where: { id: orderId },
      data: {
        subtotal: bill.subtotal,
        discount: bill.discount,
        serviceCharge: bill.serviceCharge,
        tax: bill.tax,
        total: bill.total,
        status,
      },
    });
    return this.detail(tx, orderId);
  }

  async freeTableIfIdle(tx: TenantTx, tableId: string): Promise<void> {
    const busy = await tx.order.count({ where: { tableId, status: { in: ACTIVE } } });
    if (!busy) await tx.diningTable.updateMany({ where: { id: tableId, status: 'OCCUPIED' }, data: { status: 'FREE' } });
  }

  /**
   * Prices lines from the branch menu: base price or the branch override, plus modifier deltas.
   * Validates availability and each modifier group's min/max selection.
   */
  async priceLines(tx: TenantTx, branchId: string, lines: OrderLine[]): Promise<PricedLine[]> {
    const ids = [...new Set(lines.map((l) => l.menuItemId))];
    const items = await tx.menuItem.findMany({
      where: { id: { in: ids } },
      include: {
        category: { select: { isActive: true } },
        branchSettings: { where: { branchId } },
        modifierGroups: { include: { group: { include: { options: true } } } },
      },
    });
    const byId = new Map(items.map((i) => [i.id, i]));

    return lines.map((line) => {
      const item = byId.get(line.menuItemId);
      if (!item || !item.isActive || !item.category.isActive) throw new BadRequestException('A menu item is no longer available');
      const setting = item.branchSettings[0];
      if (setting && !setting.isAvailable) throw new BadRequestException(`${item.name} is sold out`);

      const chosen = new Set(line.modifierOptionIds);
      if (chosen.size !== line.modifierOptionIds.length) throw new BadRequestException(`Duplicate option for ${item.name}`);
      const modifiers: PricedLine['modifiers'] = [];
      let matched = 0;
      for (const { group } of item.modifierGroups) {
        const picked = group.options.filter((o) => chosen.has(o.id));
        if (picked.some((o) => !o.isActive)) throw new BadRequestException(`An option for ${item.name} is no longer available`);
        if (picked.length < group.minSelect || picked.length > group.maxSelect) {
          throw new BadRequestException(
            group.minSelect === group.maxSelect
              ? `${item.name}: choose ${group.minSelect} ${group.name}`
              : `${item.name}: choose ${group.minSelect}-${group.maxSelect} ${group.name}`,
          );
        }
        matched += picked.length;
        for (const o of picked) modifiers.push({ groupName: group.name, optionName: o.name, priceDelta: o.priceDelta });
      }
      if (matched !== chosen.size) throw new BadRequestException(`Invalid option for ${item.name}`);

      const unitPrice = (setting?.priceOverride ?? item.basePrice) + modifiers.reduce((s, m) => s + m.priceDelta, 0);
      return {
        menuItemId: item.id,
        name: item.name,
        unitPrice,
        quantity: line.quantity,
        lineTotal: unitPrice * line.quantity,
        note: line.note ?? null,
        modifiers,
      };
    });
  }

  private async insertLines(tx: TenantTx, orgId: string, orderId: string, lines: PricedLine[], needsApproval: boolean): Promise<void> {
    for (const l of lines) {
      await tx.orderItem.create({
        data: {
          organizationId: orgId,
          orderId,
          menuItemId: l.menuItemId,
          name: l.name,
          unitPrice: l.unitPrice,
          quantity: l.quantity,
          lineTotal: l.lineTotal,
          note: l.note,
          needsApproval,
          modifiers: { create: l.modifiers.map((m) => ({ ...m, organizationId: orgId })) },
        },
      });
    }
  }

  /** Daily per-branch sequence; the row lock serializes concurrent orders in the same branch. */
  private async nextOrderNumber(tx: TenantTx, orgId: string, branchId: string, day: string): Promise<number> {
    const businessDate = new Date(`${day}T00:00:00Z`);
    const counter = await tx.orderCounter.upsert({
      where: { branchId_businessDate: { branchId, businessDate } },
      create: { organizationId: orgId, branchId, businessDate, lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
    });
    return counter.lastNumber;
  }

  private async log(
    tx: TenantTx,
    actor: Actor,
    orgId: string,
    entry: { action: string; entityId: string; branchId: string; data?: Prisma.InputJsonValue },
  ): Promise<void> {
    await this.audit.log(tx, actor.kind === 'staff' ? actor.user : null, {
      ...entry,
      entity: 'order',
      organizationId: orgId,
      ip: actor.kind === 'customer' ? actor.ip : undefined,
    });
  }

  emit(orgId: string, branchId: string, type: BranchEventType, order: { id: string; orderNumber: number; tableId: string | null }): void {
    this.events.emit({ organizationId: orgId, branchId, type, orderId: order.id, orderNumber: order.orderNumber, tableId: order.tableId });
  }
}

/** Shape used by the public QR flow (always dine-in at the scanned table). */
export interface QrCreate {
  type: 'DINE_IN';
  tableId: string;
  customerName?: string;
  customerPhone?: undefined;
  guests?: undefined;
  note?: string;
  deliveryAddress?: undefined;
  deliveryFee: 0;
  items: OrderLine[];
}
