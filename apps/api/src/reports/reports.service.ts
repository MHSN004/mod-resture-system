import { Injectable } from '@nestjs/common';
import { ACTIVE_ORDER_STATUSES, businessDay, type OrderStatus } from '@mrs/shared-types';
import type { ResolvedRange } from '../common/date-range';
import { resolveRange } from '../common/date-range';
import type { TenantTx } from '../prisma/prisma.service';

type BranchFilter = { branchId?: string | { in: string[] } };

/**
 * Definitions (locked):
 *  - Sales are PAID orders by business day. Gross sales = order totals (incl. tax, service, delivery).
 *  - Refunds are counted on the day they were given.
 *  - Net revenue (profit report) = gross sales − tax collected − refunds.
 *  - Profit = net revenue − expenses.
 */
@Injectable()
export class ReportsService {
  async sales(tx: TenantTx, range: ResolvedRange, branch: BranchFilter) {
    const paid = { ...branch, status: 'PAID' as const, businessDate: { gte: range.fromDate, lte: range.toDate } };

    const [totals, byType, byDayRows, byBranchRows, cancelled, payments, items] = await Promise.all([
      tx.order.aggregate({
        where: paid,
        _count: { _all: true },
        _sum: { subtotal: true, discount: true, serviceCharge: true, tax: true, deliveryFee: true, total: true },
      }),
      tx.order.groupBy({ by: ['type'], where: paid, _count: { _all: true }, _sum: { total: true } }),
      tx.order.groupBy({ by: ['businessDate'], where: paid, _count: { _all: true }, _sum: { total: true }, orderBy: { businessDate: 'asc' } }),
      tx.order.groupBy({ by: ['branchId'], where: paid, _count: { _all: true }, _sum: { total: true } }),
      tx.order.aggregate({
        where: { ...branch, status: 'CANCELLED', businessDate: { gte: range.fromDate, lte: range.toDate } },
        _count: { _all: true },
        _sum: { total: true },
      }),
      tx.payment.groupBy({
        by: ['method', 'isRefund'],
        where: { ...branch, createdAt: { gte: range.start, lt: range.end } },
        _sum: { amount: true },
      }),
      tx.orderItem.groupBy({
        by: ['name'],
        where: { kitchenStatus: { not: 'VOID' }, needsApproval: false, order: paid },
        _sum: { quantity: true, lineTotal: true },
        orderBy: { _sum: { lineTotal: 'desc' } },
        take: 15,
      }),
    ]);

    const branches = await tx.branch.findMany({ where: { id: { in: byBranchRows.map((b) => b.branchId) } }, select: { id: true, name: true, code: true } });
    const branchName = new Map(branches.map((b) => [b.id, b]));

    const methods = new Map<string, { method: string; received: number; refunded: number; net: number }>();
    for (const p of payments) {
      const m = methods.get(p.method) ?? { method: p.method, received: 0, refunded: 0, net: 0 };
      if (p.isRefund) m.refunded += p._sum.amount ?? 0;
      else m.received += p._sum.amount ?? 0;
      m.net = m.received - m.refunded;
      methods.set(p.method, m);
    }
    const refunds = [...methods.values()].reduce((s, m) => s + m.refunded, 0);
    const orders = totals._count._all;
    const gross = totals._sum.total ?? 0;

    return {
      from: range.from,
      to: range.to,
      summary: {
        orders,
        grossSales: gross,
        itemSales: totals._sum.subtotal ?? 0,
        discounts: totals._sum.discount ?? 0,
        serviceCharge: totals._sum.serviceCharge ?? 0,
        tax: totals._sum.tax ?? 0,
        deliveryFees: totals._sum.deliveryFee ?? 0,
        refunds,
        averageOrder: orders ? Math.round(gross / orders) : 0,
        cancelledOrders: cancelled._count._all,
        cancelledValue: cancelled._sum.total ?? 0,
      },
      byPaymentMethod: [...methods.values()].sort((a, b) => b.net - a.net),
      byType: byType.map((t) => ({ type: t.type, orders: t._count._all, total: t._sum.total ?? 0 })),
      byDay: byDayRows.map((d) => ({ date: d.businessDate.toISOString().slice(0, 10), orders: d._count._all, total: d._sum.total ?? 0 })),
      byBranch: byBranchRows
        .map((b) => ({ branchId: b.branchId, name: branchName.get(b.branchId)?.name ?? '', code: branchName.get(b.branchId)?.code ?? '', orders: b._count._all, total: b._sum.total ?? 0 }))
        .sort((a, b) => b.total - a.total),
      topItems: items.map((i) => ({ name: i.name, quantity: i._sum.quantity ?? 0, sales: i._sum.lineTotal ?? 0 })),
    };
  }

  async profit(tx: TenantTx, range: ResolvedRange, branch: BranchFilter) {
    const paid = { ...branch, status: 'PAID' as const, businessDate: { gte: range.fromDate, lte: range.toDate } };
    const [sales, refunds, expenses] = await Promise.all([
      tx.order.aggregate({ where: paid, _count: { _all: true }, _sum: { total: true, tax: true } }),
      tx.payment.aggregate({ where: { ...branch, isRefund: true, createdAt: { gte: range.start, lt: range.end } }, _sum: { amount: true } }),
      tx.expense.groupBy({ by: ['category'], where: { ...branch, spentOn: { gte: range.fromDate, lte: range.toDate } }, _sum: { amount: true } }),
    ]);
    const grossSales = sales._sum.total ?? 0;
    const tax = sales._sum.tax ?? 0;
    const refunded = refunds._sum.amount ?? 0;
    const netRevenue = grossSales - tax - refunded;
    const totalExpenses = expenses.reduce((s, e) => s + (e._sum.amount ?? 0), 0);
    return {
      from: range.from,
      to: range.to,
      orders: sales._count._all,
      grossSales,
      taxCollected: tax,
      refunds: refunded,
      netRevenue,
      expenses: totalExpenses,
      expensesByCategory: expenses.map((e) => ({ category: e.category, amount: e._sum.amount ?? 0 })).sort((a, b) => b.amount - a.amount),
      profit: netRevenue - totalExpenses,
      marginBps: netRevenue > 0 ? Math.round(((netRevenue - totalExpenses) * 10_000) / netRevenue) : 0,
    };
  }

  /** Today at a glance (PKT), per branch. */
  async dashboard(tx: TenantTx, branch: BranchFilter) {
    const today = resolveRange({ from: businessDay() });
    const active = [...ACTIVE_ORDER_STATUSES] as OrderStatus[];
    const [paid, open, pendingQr, byBranch, recent] = await Promise.all([
      tx.order.aggregate({ where: { ...branch, status: 'PAID', businessDate: today.fromDate }, _count: { _all: true }, _sum: { total: true } }),
      tx.order.count({ where: { ...branch, status: { in: active } } }),
      tx.order.count({ where: { ...branch, status: { in: active }, items: { some: { needsApproval: true, kitchenStatus: { not: 'VOID' } } } } }),
      tx.order.groupBy({ by: ['branchId'], where: { ...branch, status: 'PAID', businessDate: today.fromDate }, _count: { _all: true }, _sum: { total: true } }),
      tx.order.findMany({
        where: branch,
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { id: true, orderNumber: true, type: true, status: true, total: true, createdAt: true, branchId: true, table: { select: { label: true } } },
      }),
    ]);
    const branches = await tx.branch.findMany({ where: branch.branchId ? { id: branch.branchId } : {}, select: { id: true, name: true, code: true, isActive: true } });
    const salesByBranch = new Map(byBranch.map((b) => [b.branchId, b]));
    const orders = paid._count._all;
    const sales = paid._sum.total ?? 0;
    return {
      date: today.from,
      salesToday: sales,
      ordersToday: orders,
      averageOrder: orders ? Math.round(sales / orders) : 0,
      openOrders: open,
      pendingQrApprovals: pendingQr,
      branches: branches.map((b) => ({
        ...b,
        salesToday: salesByBranch.get(b.id)?._sum.total ?? 0,
        ordersToday: salesByBranch.get(b.id)?._count._all ?? 0,
      })),
      recentOrders: recent,
    };
  }
}
