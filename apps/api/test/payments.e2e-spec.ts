import { bearer, createPlan, createTestApp, login, signupOwner, SUPER_ADMIN, type TestCtx } from './helpers';

/** Discounts, split payments, cash change, refunds, receipts and the money-freezing rules. */
describe('payments (e2e)', () => {
  let ctx: TestCtx;
  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let branchId: string;
  let cashier: string;
  let manager: string;
  let itemId: string;
  let tableId: string;
  let orderId: string;
  let firstPaymentId: string;

  const auth = () => bearer(owner.accessToken);
  const newOrder = async (body: Record<string, unknown> = { type: 'TAKEAWAY' }, qty = 2) =>
    (await ctx.http().post(`/branches/${branchId}/orders`).set(auth()).send({ ...body, items: [{ menuItemId: itemId, quantity: qty }] }).expect(201)).body;

  beforeAll(async () => {
    ctx = await createTestApp();
    const admin = await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await createPlan(ctx, admin.accessToken, { code: 'PRO', monthlyPriceRupees: 9000, maxBranches: 3, maxStaff: 10 });
    owner = await signupOwner(ctx, 'Karahi House');
    branchId = (await ctx.http().post('/branches').set(auth()).send({ name: 'Main', code: 'MN', city: 'Karachi', taxBps: 1600 }).expect(201)).body.id;
    for (const [role, email] of [['CASHIER', 'c@kh.pk'], ['MANAGER', 'm@kh.pk']] as const) {
      await ctx.http().post('/staff').set(auth()).send({ name: role, email, password: 'password-123', role, branchIds: [branchId] }).expect(201);
    }
    cashier = (await login(ctx, 'c@kh.pk', 'password-123')).accessToken;
    manager = (await login(ctx, 'm@kh.pk', 'password-123')).accessToken;
    const cat = await ctx.http().post('/menu/categories').set(auth()).send({ name: 'Karahi' }).expect(201);
    itemId = (await ctx.http().post('/menu/items').set(auth()).send({ categoryId: cat.body.id, name: 'Chicken Karahi', price: 1000 }).expect(201)).body.id;
    await ctx.http().post(`/branches/${branchId}/tables`).set(auth()).send({ label: 'A1' }).expect(201);
    tableId = (await ctx.http().get(`/branches/${branchId}/floor`).set(auth()).expect(200)).body.tables[0].id;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('discounts need manager permission and cannot exceed the bill', async () => {
    const order = await newOrder();
    orderId = order.id;
    expect(order.total).toBe(232_000); // 2,000 + 16% tax

    await ctx.http().post(`/orders/${orderId}/discount`).set(bearer(cashier)).send({ type: 'PERCENT', value: 10, reason: 'Regular' }).expect(403);
    await ctx.http().post(`/orders/${orderId}/discount`).set(bearer(manager)).send({ type: 'AMOUNT', value: 5000, reason: 'Too much' }).expect(400);
    const d = await ctx.http().post(`/orders/${orderId}/discount`).set(bearer(manager)).send({ type: 'PERCENT', value: 10, reason: 'Regular customer' }).expect(200);
    expect(d.body).toMatchObject({ discount: 20_000, tax: 28_800, total: 208_800 }); // tax on discounted amount
  });

  it('split payment: digital needs a transaction id, cash gives change, overpaying is blocked', async () => {
    await ctx.http().post(`/orders/${orderId}/payments`).set(bearer(cashier)).send({ method: 'JAZZCASH', amount: 500 }).expect(400);

    const first = await ctx.http().post(`/orders/${orderId}/payments`).set(bearer(cashier)).send({ method: 'JAZZCASH', amount: 1000, reference: 'JC12345' }).expect(201);
    firstPaymentId = first.body.payment.id;
    expect(first.body).toMatchObject({ balance: 108_800, change: 0 });
    expect(first.body.order.status).toBe('IN_KITCHEN');

    await ctx.http().post(`/orders/${orderId}/payments`).set(bearer(cashier)).send({ method: 'CASH', amount: 2000 }).expect(400);
    await ctx.http().post(`/orders/${orderId}/payments`).set(bearer(cashier)).send({ method: 'CASH', tendered: 500 }).expect(400);

    const rest = await ctx.http().post(`/orders/${orderId}/payments`).set(bearer(cashier)).send({ method: 'CASH', tendered: 1100 }).expect(201);
    expect(rest.body).toMatchObject({ balance: 0, change: 1_200 }); // Rs 1,100 − Rs 1,088
    expect(rest.body.order.status).toBe('PAID');
    expect(rest.body.order.paidAt).toBeTruthy();

    await ctx.http().post(`/orders/${orderId}/payments`).set(bearer(cashier)).send({ method: 'CASH' }).expect(400);
    await ctx.http().post(`/orders/${orderId}/discount`).set(bearer(manager)).send({ type: 'PERCENT', value: 5, reason: 'Late' }).expect(400);
    await ctx.http().post(`/orders/${orderId}/items`).set(auth()).send({ items: [{ menuItemId: itemId, quantity: 1 }] }).expect(400);
  });

  it('a paid order and its payments are frozen in the database itself', async () => {
    await expect(ctx.prisma.order.update({ where: { id: orderId }, data: { total: 1 } })).rejects.toThrow();
    await expect(ctx.prisma.payment.update({ where: { id: firstPaymentId }, data: { amount: 1 } })).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.payment.delete({ where: { id: firstPaymentId } })).rejects.toThrow(/append-only/);
  });

  it('refunds are owner-only, linked rows, and capped at what was paid', async () => {
    await ctx.http().post(`/payments/${firstPaymentId}/refund`).set(bearer(manager)).send({ amount: 100, reason: 'Cold food' }).expect(403);
    const r = await ctx.http().post(`/payments/${firstPaymentId}/refund`).set(auth()).send({ amount: 500, reason: 'Cold food' }).expect(201);
    expect(r.body.refund).toMatchObject({ isRefund: true, refundOfId: firstPaymentId, amount: 50_000, method: 'JAZZCASH' });
    await ctx.http().post(`/payments/${firstPaymentId}/refund`).set(auth()).send({ amount: 600, reason: 'Again' }).expect(400);
  });

  it('receipt shows items, rates, payments with change and refunds', async () => {
    const rc = await ctx.http().get(`/orders/${orderId}/receipt`).set(bearer(cashier)).expect(200);
    expect(rc.body.restaurant.name).toBe('Karahi House');
    expect(rc.body.order.receiptNo).toMatch(/^MN-\d{8}-001$/);
    expect(rc.body.items).toEqual([{ name: 'Chicken Karahi', modifiers: [], quantity: 2, unitPrice: 100_000, lineTotal: 200_000 }]);
    expect(rc.body.totals).toMatchObject({ subtotal: 200_000, discount: 20_000, tax: 28_800, taxBps: 1600, total: 208_800 });
    expect(rc.body.payments).toHaveLength(3);
    expect(rc.body.payments[1]).toMatchObject({ method: 'CASH', tendered: 110_000, change: 1_200 });
    expect(rc.body.paid).toBe(158_800);
  });

  it('paying a dine-in order frees the table', async () => {
    const order = await newOrder({ type: 'DINE_IN', tableId }, 1);
    let floor = await ctx.http().get(`/branches/${branchId}/floor`).set(auth()).expect(200);
    expect(floor.body.tables[0].status).toBe('OCCUPIED');
    await ctx.http().post(`/orders/${order.id}/payments`).set(bearer(cashier)).send({ method: 'CARD' }).expect(201);
    floor = await ctx.http().get(`/branches/${branchId}/floor`).set(auth()).expect(200);
    expect(floor.body.tables[0]).toMatchObject({ status: 'FREE', activeOrder: null });
  });

  it('an order with money received cannot be cancelled until it is refunded', async () => {
    const order = await newOrder();
    const p = await ctx.http().post(`/orders/${order.id}/payments`).set(bearer(cashier)).send({ method: 'CASH', amount: 500 }).expect(201);
    await ctx.http().post(`/orders/${order.id}/cancel`).set(bearer(manager)).send({ reason: 'Left' }).expect(400);
    await ctx.http().post(`/payments/${p.body.payment.id}/refund`).set(auth()).send({ amount: 500, reason: 'Left' }).expect(201);
    const c = await ctx.http().post(`/orders/${order.id}/cancel`).set(bearer(manager)).send({ reason: 'Left' }).expect(200);
    expect(c.body.status).toBe('CANCELLED');
  });

  it('bills can still be settled after the subscription expires', async () => {
    const order = await newOrder();
    await ctx.prisma.subscription.update({ where: { organizationId: owner.orgId }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    await ctx.http().post(`/branches/${branchId}/orders`).set(auth()).send({ type: 'TAKEAWAY', items: [{ menuItemId: itemId, quantity: 1 }] }).expect(402);
    const paid = await ctx.http().post(`/orders/${order.id}/payments`).set(bearer(cashier)).send({ method: 'EASYPAISA', reference: 'EP-998877' }).expect(201);
    expect(paid.body.order.status).toBe('PAID');
  });
});
