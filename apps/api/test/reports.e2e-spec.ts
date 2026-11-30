import { businessDay } from '@mrs/shared-types';
import { bearer, createPlan, createTestApp, login, signupOwner, SUPER_ADMIN, type TestCtx } from './helpers';

/** Expenses, sales report, owner-only profit, dashboard, and branch scoping of reports. */
describe('reports (e2e)', () => {
  let ctx: TestCtx;
  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let b1: string;
  let b2: string;
  let manager: string;
  let itemId: string;
  const today = businessDay();
  const auth = () => bearer(owner.accessToken);

  async function sale(branchId: string, qty: number, method = 'CASH') {
    const o = await ctx.http().post(`/branches/${branchId}/orders`).set(auth()).send({ type: 'TAKEAWAY', items: [{ menuItemId: itemId, quantity: qty }] }).expect(201);
    const body: Record<string, unknown> = { method };
    if (method !== 'CASH' && method !== 'CARD') body.reference = 'TX-123456';
    return (await ctx.http().post(`/orders/${o.body.id}/payments`).set(auth()).send(body).expect(201)).body;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const admin = await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await createPlan(ctx, admin.accessToken, { code: 'PRO', monthlyPriceRupees: 9000, maxBranches: 3, maxStaff: 10 });
    owner = await signupOwner(ctx, 'Tikka Town');
    b1 = (await ctx.http().post('/branches').set(auth()).send({ name: 'Clifton', code: 'CLF', city: 'Karachi', taxBps: 1000 }).expect(201)).body.id;
    b2 = (await ctx.http().post('/branches').set(auth()).send({ name: 'Saddar', code: 'SDR', city: 'Karachi', taxBps: 1000 }).expect(201)).body.id;
    await ctx.http().post('/staff').set(auth()).send({ name: 'Manager Moin', email: 'm@tt.pk', password: 'password-123', role: 'MANAGER', branchIds: [b1] }).expect(201);
    manager = (await login(ctx, 'm@tt.pk', 'password-123')).accessToken;
    const cat = await ctx.http().post('/menu/categories').set(auth()).send({ name: 'BBQ' }).expect(201);
    itemId = (await ctx.http().post('/menu/items').set(auth()).send({ categoryId: cat.body.id, name: 'Seekh Kabab', price: 500 }).expect(201)).body.id;

    await sale(b1, 2); // 1,000 + 10% = 1,100
    const jc = await sale(b1, 4, 'JAZZCASH'); // 2,000 + 10% = 2,200
    await sale(b2, 1, 'CARD'); // 500 + 10% = 550
    await ctx.http().post(`/payments/${jc.payment.id}/refund`).set(auth()).send({ amount: 200, reason: 'Late' }).expect(201);
    const cancelled = await ctx.http().post(`/branches/${b1}/orders`).set(auth()).send({ type: 'TAKEAWAY', items: [{ menuItemId: itemId, quantity: 1 }] }).expect(201);
    await ctx.http().post(`/orders/${cancelled.body.id}/cancel`).set(auth()).send({ reason: 'Test' }).expect(200);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('manager records expenses for their branch only and edits only their own', async () => {
    const e = await ctx.http().post('/expenses').set(bearer(manager)).send({ branchId: b1, category: 'GAS', amount: 300, vendor: 'SSGC' }).expect(201);
    expect(e.body).toMatchObject({ amount: 30_000, category: 'GAS' });
    await ctx.http().post('/expenses').set(bearer(manager)).send({ branchId: b2, category: 'RENT', amount: 100 }).expect(403);
    await ctx.http().post('/expenses').set(bearer(manager)).send({ branchId: b1, category: 'RENT', amount: 100, spentOn: '2999-01-01' }).expect(400);

    const ownerExpense = await ctx.http().post('/expenses').set(auth()).send({ branchId: b1, category: 'SALARIES', amount: 400 }).expect(201);
    await ctx.http().patch(`/expenses/${ownerExpense.body.id}`).set(bearer(manager)).send({ amount: 1 }).expect(403);
    await ctx.http().patch(`/expenses/${e.body.id}`).set(bearer(manager)).send({ amount: 350 }).expect(200);
    await ctx.http().post('/expenses').set(auth()).send({ branchId: b2, category: 'RENT', amount: 1000 }).expect(201);

    const mine = await ctx.http().get('/expenses').set(bearer(manager)).expect(200);
    expect(mine.body.total).toBe(75_000); // only branch 1: 350 + 400
    const all = await ctx.http().get(`/expenses?from=${today}&to=${today}`).set(auth()).expect(200);
    expect(all.body.total).toBe(175_000);
  });

  it('sales report: totals, payment methods net of refunds, top items, cancellations', async () => {
    const r = await ctx.http().get(`/reports/sales?from=${today}&to=${today}`).set(auth()).expect(200);
    expect(r.body.summary).toMatchObject({
      orders: 3,
      grossSales: 385_000,
      itemSales: 350_000,
      tax: 35_000,
      refunds: 20_000,
      averageOrder: 128_333,
      cancelledOrders: 1,
      cancelledValue: 55_000,
    });
    const jc = r.body.byPaymentMethod.find((m: { method: string }) => m.method === 'JAZZCASH');
    expect(jc).toEqual({ method: 'JAZZCASH', received: 220_000, refunded: 20_000, net: 200_000 });
    expect(r.body.topItems).toEqual([{ name: 'Seekh Kabab', quantity: 7, sales: 350_000 }]);
    expect(r.body.byBranch.map((b: { code: string; total: number }) => [b.code, b.total])).toEqual([
      ['CLF', 330_000],
      ['SDR', 55_000],
    ]);
    expect(r.body.byDay).toEqual([{ date: today, orders: 3, total: 385_000 }]);
  });

  it('managers see only their branch in reports and never the profit report', async () => {
    const r = await ctx.http().get('/reports/sales').set(bearer(manager)).expect(200);
    expect(r.body.summary.orders).toBe(2);
    expect(r.body.summary.grossSales).toBe(330_000);
    await ctx.http().get(`/reports/sales?branchId=${b2}`).set(bearer(manager)).expect(403);
    await ctx.http().get('/reports/profit').set(bearer(manager)).expect(403);
  });

  it('profit = sales − tax − refunds − expenses (owner only)', async () => {
    const p = await ctx.http().get('/reports/profit').set(auth()).expect(200);
    // 3,850 − 350 tax − 200 refund = 3,300 net revenue; expenses 1,750 → profit 1,550
    expect(p.body).toMatchObject({ grossSales: 385_000, taxCollected: 35_000, refunds: 20_000, netRevenue: 330_000, expenses: 175_000, profit: 155_000 });
    expect(p.body.expensesByCategory[0]).toEqual({ category: 'RENT', amount: 100_000 });

    const one = await ctx.http().get(`/reports/profit?branchId=${b2}`).set(auth()).expect(200);
    expect(one.body).toMatchObject({ grossSales: 55_000, netRevenue: 50_000, expenses: 100_000, profit: -50_000 });
  });

  it('dashboard shows today per branch; validates ranges', async () => {
    const d = await ctx.http().get('/reports/dashboard').set(auth()).expect(200);
    expect(d.body).toMatchObject({ date: today, salesToday: 385_000, ordersToday: 3, openOrders: 0 });
    expect(d.body.branches).toHaveLength(2);
    const md = await ctx.http().get('/reports/dashboard').set(bearer(manager)).expect(200);
    expect(md.body.salesToday).toBe(330_000);

    await ctx.http().get('/reports/sales?from=2026-02-01&to=2026-01-01').set(auth()).expect(400);
    await ctx.http().get('/reports/sales?from=2020-01-01&to=2026-01-01').set(auth()).expect(400);
  });
});
