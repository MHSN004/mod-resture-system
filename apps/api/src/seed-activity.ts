/**
 * Realistic demo activity for the demo restaurant: 14 days of paid and cancelled orders in every branch,
 * a few refunds, daily expenses, and live orders right now (in the kitchen, ready, served, waiting for
 * QR approval, out for delivery). Deterministic (seeded random) so every run looks the same.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { applyBps, businessDay, computeBill } from '@mrs/shared-types';

type Method = 'CASH' | 'CARD' | 'JAZZCASH' | 'EASYPAISA';
type Type = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

const rs = (rupees: number) => Math.round(rupees * 100);

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ['Ali', 'Ayesha', 'Hamza', 'Fatima', 'Usman', 'Zainab', 'Bilal', 'Hira', 'Saad', 'Mahnoor', 'Ahmed', 'Iqra'];
const STREETS = ['House 12, Street 4, Model Town', 'Flat 3B, Askari 10', 'House 55, Block C, Johar Town', 'Plot 7, Bahria Town', 'House 21, F-Block, DHA'];
const RIDERS = ['Kashif', 'Imran', 'Shahid'];

export async function seedActivity(prisma: PrismaClient, orgId: string) {
  const r = mulberry32(20261201);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const between = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));

  const branches = await prisma.branch.findMany({ where: { organizationId: orgId }, include: { tables: true }, orderBy: { createdAt: 'asc' } });
  const items = await prisma.menuItem.findMany({
    where: { organizationId: orgId },
    include: { modifierGroups: { orderBy: { sortOrder: 'asc' }, include: { group: { include: { options: { orderBy: { sortOrder: 'asc' } } } } } } },
  });
  const users = await prisma.user.findMany({ where: { organizationId: orgId }, include: { branches: true } });
  const staff = (branchId: string, role: string) => users.find((u) => u.role === role && u.branches.some((b) => b.branchId === branchId))?.id ?? null;

  // Popular items come up more often.
  const weighted = items.flatMap((i) => Array(/Biryani|Tikka|Karahi|Naan|Soft Drink/.test(i.name) ? 3 : 1).fill(i) as typeof items);

  const counters = new Map<string, number>();
  const nextNumber = (branchId: string, day: string) => {
    const k = `${branchId}|${day}`;
    const n = (counters.get(k) ?? 0) + 1;
    counters.set(k, n);
    return n;
  };

  function buildLines(kitchenStatus: 'SERVED' | 'PENDING' | 'PREPARING' | 'READY', needsApproval = false) {
    const lines: Prisma.OrderItemCreateWithoutOrderInput[] = [];
    let subtotal = 0;
    const used = new Set<string>();
    for (let n = between(1, 4); n > 0; n--) {
      const item = pick(weighted);
      if (used.has(item.id)) continue;
      used.add(item.id);
      const modifiers: { groupName: string; optionName: string; priceDelta: number; organizationId: string }[] = [];
      for (const { group } of item.modifierGroups) {
        if (group.minSelect >= 1 || r() < 0.25) {
          const o = pick(group.options);
          modifiers.push({ groupName: group.name, optionName: o.name, priceDelta: o.priceDelta, organizationId: orgId });
        }
      }
      const unitPrice = item.basePrice + modifiers.reduce((s, m) => s + m.priceDelta, 0);
      const quantity = /Naan/.test(item.name) ? between(2, 6) : between(1, 3);
      subtotal += unitPrice * quantity;
      lines.push({
        organizationId: orgId,
        menuItemId: item.id,
        name: item.name,
        unitPrice,
        quantity,
        lineTotal: unitPrice * quantity,
        kitchenStatus,
        needsApproval,
        modifiers: { create: modifiers },
      });
    }
    return { lines, subtotal };
  }

  const stats = { paid: 0, cancelled: 0, live: 0, expenses: 0 };
  const paidForRefund: { id: string; paymentId: string; amount: number; method: Method; branchId: string; at: Date }[] = [];
  const now = new Date();
  const today = businessDay(now);
  const minutesToday = Math.floor((now.getTime() - new Date(`${today}T00:00:00+05:00`).getTime()) / 60_000);

  for (const branch of branches) {
    const cashier = staff(branch.id, 'CASHIER');
    const waiter = staff(branch.id, 'WAITER');
    const manager = staff(branch.id, 'MANAGER');

    for (let back = 13; back >= 0; back--) {
      const day = businessDay(new Date(now.getTime() - back * 86_400_000));
      const weekday = new Date(`${day}T12:00:00+05:00`).getUTCDay();
      const weekend = weekday === 0 || weekday === 5 || weekday === 6;
      let count = back === 0 ? Math.min(6, Math.floor(minutesToday / 15)) : between(12, 20) + (weekend ? 8 : 0);
      if (branch.code !== 'GLB') count = Math.round(count * 0.7);

      for (let i = 0; i < count; i++) {
        const createdAt =
          back === 0
            ? new Date(now.getTime() - between(5, Math.max(6, minutesToday - 2)) * 60_000)
            : new Date(`${day}T${String(between(12, 23)).padStart(2, '0')}:${String(between(0, 59)).padStart(2, '0')}:00+05:00`);
        const roll = r();
        const type: Type = roll < 0.6 ? 'DINE_IN' : roll < 0.9 ? 'TAKEAWAY' : 'DELIVERY';
        const { lines, subtotal } = buildLines('SERVED');
        if (!lines.length) continue;
        const discount = r() < 0.1 ? applyBps(subtotal, 1000) : 0;
        const scBps = type === 'DINE_IN' ? branch.serviceChargeBps : 0;
        const fee = type === 'DELIVERY' ? rs(150) : 0;
        const bill = computeBill(subtotal, discount, scBps, branch.taxBps, fee);
        const cancelled = r() < 0.05;
        const paidAt = new Date(Math.min(createdAt.getTime() + between(20, 70) * 60_000, now.getTime() - 60_000));
        const method: Method = pick(['CASH', 'CASH', 'CASH', 'CASH', 'CARD', 'CARD', 'JAZZCASH', 'JAZZCASH', 'EASYPAISA'] as const);
        const tendered = method === 'CASH' ? Math.ceil(bill.total / rs(500)) * rs(500) : null;
        const name = pick(NAMES);

        const order = await prisma.order.create({
          data: {
            organizationId: orgId,
            branchId: branch.id,
            businessDate: new Date(`${day}T00:00:00Z`),
            orderNumber: nextNumber(branch.id, day),
            type,
            source: type === 'DINE_IN' ? 'WAITER' : 'POS',
            status: cancelled ? 'CANCELLED' : 'PAID',
            tableId: type === 'DINE_IN' ? pick(branch.tables).id : null,
            guests: type === 'DINE_IN' ? between(1, 6) : null,
            customerName: type === 'DINE_IN' ? null : name,
            customerPhone: type === 'DELIVERY' ? `03${between(100000000, 499999999)}` : null,
            deliveryAddress: type === 'DELIVERY' ? pick(STREETS) : null,
            deliveryStatus: type === 'DELIVERY' ? 'DELIVERED' : null,
            riderName: type === 'DELIVERY' ? pick(RIDERS) : null,
            subtotal: bill.subtotal,
            discount: bill.discount,
            serviceCharge: bill.serviceCharge,
            tax: bill.tax,
            deliveryFee: bill.deliveryFee,
            total: bill.total,
            taxBps: branch.taxBps,
            serviceChargeBps: scBps,
            createdById: type === 'DINE_IN' ? waiter : cashier,
            acceptedAt: createdAt,
            createdAt,
            paidAt: cancelled ? null : paidAt,
            cancelledAt: cancelled ? new Date(createdAt.getTime() + 10 * 60_000) : null,
            cancelReason: cancelled ? pick(['Customer left', 'Wrong order', 'Kitchen delay']) : null,
            items: { create: lines },
            payments: cancelled
              ? undefined
              : {
                  create: {
                    organizationId: orgId,
                    branchId: branch.id,
                    method,
                    amount: bill.total,
                    tendered,
                    reference: method === 'CASH' || method === 'CARD' ? null : String(between(1000000000, 9999999999)),
                    receivedById: cashier,
                    createdAt: paidAt,
                  },
                },
          },
          include: { payments: true },
        });
        if (cancelled) stats.cancelled++;
        else {
          stats.paid++;
          const p = order.payments[0];
          if (p && back >= 2 && back <= 10) paidForRefund.push({ id: order.id, paymentId: p.id, amount: p.amount, method, branchId: branch.id, at: paidAt });
        }
      }
    }

    // Expenses for the last 14 days.
    const expense = async (back: number, category: Prisma.ExpenseCreateManyInput['category'], rupees: number, vendor: string, note?: string) => {
      const day = businessDay(new Date(now.getTime() - back * 86_400_000));
      await prisma.expense.create({
        data: { organizationId: orgId, branchId: branch.id, category, amount: rs(rupees), spentOn: new Date(`${day}T00:00:00Z`), method: 'CASH', vendor, note, createdById: manager },
      });
      stats.expenses++;
    };
    const scale = branch.code === 'GLB' ? 1 : 0.8;
    for (let back = 13; back >= 1; back--) {
      await expense(back, 'INGREDIENTS', Math.round(between(9000, 16000) * scale), pick(['Akbari Mandi', 'Bilal Poultry', 'Metro Cash & Carry']));
      if (back % 3 === 0) await expense(back, 'GAS', Math.round(between(2500, 4000) * scale), 'LPG supplier');
    }
    await expense(12, 'RENT', Math.round(250000 * scale), 'Landlord', 'Monthly rent');
    await expense(10, 'SALARIES', Math.round(320000 * scale), 'Staff', 'Monthly salaries');
    await expense(8, 'UTILITIES', Math.round(48000 * scale), 'Electricity bill');
    await expense(5, 'MAINTENANCE', Math.round(between(4000, 9000) * scale), 'AC service');
    await expense(3, 'MARKETING', Math.round(15000 * scale), 'Social media ads');
  }

  // Two refunds on past orders.
  for (const p of paidForRefund.slice(0, 2)) {
    await prisma.payment.create({
      data: {
        organizationId: orgId,
        branchId: p.branchId,
        orderId: p.id,
        method: p.method,
        amount: Math.min(p.amount, rs(500)),
        isRefund: true,
        refundOfId: p.paymentId,
        reason: 'Item was cold',
        createdAt: new Date(p.at.getTime() + 30 * 60_000),
      },
    });
  }

  // Live service right now.
  const live: { branch: (typeof branches)[number]; table: number | null; type: Type; status: 'OPEN' | 'IN_KITCHEN' | 'READY' | 'SERVED'; kitchen: 'PENDING' | 'PREPARING' | 'READY' | 'SERVED'; ago: number; qr?: boolean }[] = [];
  const [glb, khi] = branches;
  if (glb) {
    live.push(
      { branch: glb, table: 0, type: 'DINE_IN', status: 'IN_KITCHEN', kitchen: 'PREPARING', ago: 9 },
      { branch: glb, table: 1, type: 'DINE_IN', status: 'READY', kitchen: 'READY', ago: 18 },
      { branch: glb, table: 2, type: 'DINE_IN', status: 'SERVED', kitchen: 'SERVED', ago: 35 },
      { branch: glb, table: 4, type: 'DINE_IN', status: 'OPEN', kitchen: 'PENDING', ago: 2, qr: true },
      { branch: glb, table: null, type: 'TAKEAWAY', status: 'IN_KITCHEN', kitchen: 'PENDING', ago: 4 },
      { branch: glb, table: null, type: 'DELIVERY', status: 'READY', kitchen: 'READY', ago: 25 },
    );
  }
  if (khi) {
    live.push(
      { branch: khi, table: 0, type: 'DINE_IN', status: 'IN_KITCHEN', kitchen: 'PENDING', ago: 6 },
      { branch: khi, table: 1, type: 'DINE_IN', status: 'READY', kitchen: 'READY', ago: 15 },
    );
  }
  for (const l of live) {
    const table = l.table !== null ? l.branch.tables.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))[l.table] : undefined;
    const createdAt = new Date(now.getTime() - l.ago * 60_000);
    const day = businessDay(createdAt);
    const { lines, subtotal } = buildLines(l.kitchen, !!l.qr);
    if (!lines.length) continue;
    const billable = l.qr ? 0 : subtotal;
    const scBps = l.type === 'DINE_IN' ? l.branch.serviceChargeBps : 0;
    const fee = l.type === 'DELIVERY' ? rs(150) : 0;
    const bill = computeBill(billable, 0, scBps, l.branch.taxBps, fee);
    await prisma.order.create({
      data: {
        organizationId: orgId,
        branchId: l.branch.id,
        businessDate: new Date(`${day}T00:00:00Z`),
        orderNumber: nextNumber(l.branch.id, day),
        type: l.type,
        source: l.qr ? 'QR' : l.type === 'DINE_IN' ? 'WAITER' : 'POS',
        status: l.status,
        tableId: table?.id ?? null,
        guests: table ? between(2, 5) : null,
        customerName: l.qr ? 'Sara' : l.type === 'DINE_IN' ? null : pick(NAMES),
        customerPhone: l.type === 'DELIVERY' ? '03211234567' : null,
        deliveryAddress: l.type === 'DELIVERY' ? 'Flat 4, Gulgasht Colony' : null,
        deliveryStatus: l.type === 'DELIVERY' ? 'OUT_FOR_DELIVERY' : null,
        riderName: l.type === 'DELIVERY' ? 'Kashif' : null,
        subtotal: bill.subtotal,
        discount: 0,
        serviceCharge: bill.serviceCharge,
        tax: bill.tax,
        deliveryFee: bill.deliveryFee,
        total: bill.total,
        taxBps: l.branch.taxBps,
        serviceChargeBps: scBps,
        createdById: l.qr ? null : staff(l.branch.id, l.type === 'DINE_IN' ? 'WAITER' : 'CASHIER'),
        acceptedAt: l.qr ? null : createdAt,
        createdAt,
        items: { create: lines },
      },
    });
    if (table) await prisma.diningTable.update({ where: { id: table.id }, data: { status: 'OCCUPIED' } });
    stats.live++;
  }

  for (const [k, lastNumber] of counters) {
    const [branchId, day] = k.split('|') as [string, string];
    await prisma.orderCounter.upsert({
      where: { branchId_businessDate: { branchId, businessDate: new Date(`${day}T00:00:00Z`) } },
      create: { organizationId: orgId, branchId, businessDate: new Date(`${day}T00:00:00Z`), lastNumber },
      update: { lastNumber },
    });
  }
  return stats;
}
