import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { applyBps, type PaymentMethod } from '@mrs/shared-types';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { InventoryService } from '../inventory/inventory.service';
import { OrdersService, type OrderDetail } from '../orders/orders.service';
import type { TenantTx } from '../prisma/prisma.service';

const DIGITAL: readonly PaymentMethod[] = ['JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'];

/** Money received for an order: payments minus refunds. */
export function netPaid(payments: { amount: number; isRefund: boolean }[]): number {
  return payments.reduce((s, p) => s + (p.isRefund ? -p.amount : p.amount), 0);
}

export interface DiscountInput {
  type: 'AMOUNT' | 'PERCENT';
  value: number; // paisa for AMOUNT, basis points for PERCENT
  reason: string;
}

export interface PaymentInput {
  method: PaymentMethod;
  amount?: number; // paisa; default = remaining balance
  tendered?: number; // paisa, cash only
  reference?: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
  ) {}

  async discount(tx: TenantTx, user: AuthUser, orderId: string, input: DiscountInput): Promise<OrderDetail> {
    const order = await this.orders.load(tx, user, orderId);
    this.assertPayable(order);
    if (netPaid(order.payments) > 0) throw new BadRequestException('Apply discounts before taking payment');
    const amount = input.type === 'AMOUNT' ? input.value : applyBps(order.subtotal, input.value);
    if (amount > order.subtotal) throw new BadRequestException('Discount is larger than the bill');
    const detail = await this.orders.recompute(tx, orderId, { discount: amount });
    await this.audit.log(tx, user, {
      action: 'order.discount',
      entity: 'order',
      entityId: orderId,
      branchId: order.branchId,
      data: { type: input.type, value: input.value, amount, reason: input.reason, subtotal: order.subtotal },
    });
    this.orders.emit(user.organizationId!, order.branchId, 'order.updated', detail);
    return detail;
  }

  /**
   * Takes a (possibly partial) payment. Split bills = several payments. When the balance reaches
   * zero the order becomes PAID, its money is frozen and the table is freed.
   */
  async pay(tx: TenantTx, user: AuthUser, orderId: string, input: PaymentInput) {
    await this.orders.load(tx, user, orderId); // access check
    const order = await this.orders.recompute(tx, orderId);
    this.assertPayable(order);
    if (order.total <= 0) throw new BadRequestException('Nothing to pay');

    const balance = order.total - netPaid(order.payments);
    const amount = input.amount ?? balance;
    if (amount <= 0) throw new BadRequestException('Amount must be more than zero');
    if (amount > balance) throw new BadRequestException(`Only Rs ${(balance / 100).toFixed(2)} is left to pay`);

    if (input.method === 'CASH') {
      if (input.tendered !== undefined && input.tendered < amount) throw new BadRequestException('Cash received is less than the amount');
    } else if (input.tendered !== undefined) {
      throw new BadRequestException('Cash received only applies to cash payments');
    }
    if (DIGITAL.includes(input.method) && !input.reference) {
      throw new BadRequestException('Enter the transaction ID for JazzCash, Easypaisa or bank payments');
    }

    const payment = await tx.payment.create({
      data: {
        organizationId: order.organizationId,
        branchId: order.branchId,
        orderId,
        method: input.method,
        amount,
        tendered: input.method === 'CASH' ? (input.tendered ?? amount) : null,
        reference: input.reference ?? null,
        receivedById: user.id,
      },
    });

    const fullyPaid = amount === balance;
    if (fullyPaid) {
      await tx.order.update({ where: { id: orderId }, data: { status: 'PAID', paidAt: new Date() } });
      if (order.tableId) await this.orders.freeTableIfIdle(tx, order.tableId);
      await this.inventory.deductForOrder(tx, order, user.id);
    }
    await this.audit.log(tx, user, {
      action: fullyPaid ? 'order.paid' : 'order.partial_payment',
      entity: 'order',
      entityId: orderId,
      branchId: order.branchId,
      data: { paymentId: payment.id, method: input.method, amount, balanceBefore: balance },
    });

    const detail = await this.orders.detail(tx, orderId);
    this.orders.emit(user.organizationId!, order.branchId, fullyPaid ? 'order.paid' : 'order.updated', detail);
    return { order: detail, payment, change: payment.tendered !== null ? payment.tendered - amount : 0, balance: balance - amount };
  }

  /** Refunds are new rows linked to the original payment; the original is never edited. */
  async refund(tx: TenantTx, user: AuthUser, paymentId: string, amount: number, reason: string) {
    const original = await tx.payment.findUnique({ where: { id: paymentId }, include: { refunds: true } });
    if (!original || original.isRefund) throw new NotFoundException('Payment not found');
    assertBranchAccess(user, original.branchId);
    const refunded = original.refunds.reduce((s, r) => s + r.amount, 0);
    const refundable = original.amount - refunded;
    if (amount > refundable) throw new BadRequestException(`Only Rs ${(refundable / 100).toFixed(2)} of this payment can be refunded`);

    const refund = await tx.payment.create({
      data: {
        organizationId: original.organizationId,
        branchId: original.branchId,
        orderId: original.orderId,
        method: original.method,
        amount,
        isRefund: true,
        refundOfId: original.id,
        reason,
        receivedById: user.id,
      },
    });
    await this.audit.log(tx, user, {
      action: 'payment.refund',
      entity: 'payment',
      entityId: original.id,
      branchId: original.branchId,
      data: { refundId: refund.id, orderId: original.orderId, amount, reason },
    });
    const detail = await this.orders.detail(tx, original.orderId);
    this.orders.emit(user.organizationId!, original.branchId, 'order.updated', detail);
    return { refund, order: detail };
  }

  async receipt(tx: TenantTx, user: AuthUser, orderId: string) {
    const order = await this.orders.load(tx, user, orderId);
    const [org, branch] = await Promise.all([
      tx.organization.findUniqueOrThrow({ where: { id: order.organizationId }, select: { name: true, ntn: true, phone: true } }),
      tx.branch.findUniqueOrThrow({ where: { id: order.branchId }, select: { name: true, code: true, city: true, address: true, phone: true } }),
    ]);
    const paid = netPaid(order.payments);
    return {
      restaurant: org,
      branch,
      order: {
        id: order.id,
        number: order.orderNumber,
        receiptNo: `${branch.code}-${order.businessDate.toISOString().slice(0, 10).replace(/-/g, '')}-${String(order.orderNumber).padStart(3, '0')}`,
        type: order.type,
        status: order.status,
        table: order.table?.label ?? null,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        deliveryAddress: order.deliveryAddress,
        createdAt: order.createdAt,
        paidAt: order.paidAt,
        servedBy: order.createdBy?.name ?? null,
      },
      items: order.items
        .filter((i) => i.kitchenStatus !== 'VOID' && !i.needsApproval)
        .map((i) => ({
          name: i.name,
          modifiers: i.modifiers.map((m) => m.optionName),
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal,
        })),
      totals: {
        subtotal: order.subtotal,
        discount: order.discount,
        serviceCharge: order.serviceCharge,
        serviceChargeBps: order.serviceChargeBps,
        tax: order.tax,
        taxBps: order.taxBps,
        deliveryFee: order.deliveryFee,
        total: order.total,
      },
      payments: order.payments.map((p) => ({
        id: p.id,
        method: p.method,
        amount: p.amount,
        isRefund: p.isRefund,
        tendered: p.tendered,
        change: p.tendered !== null ? p.tendered - p.amount : null,
        reference: p.reference,
        at: p.createdAt,
      })),
      paid,
      balance: order.status === 'CANCELLED' ? 0 : order.total - paid,
    };
  }

  private assertPayable(order: OrderDetail): void {
    if (order.status === 'PAID') throw new BadRequestException('Order is already paid');
    if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');
    if (order.status === 'OPEN') throw new BadRequestException('Approve the customer order first');
  }
}
