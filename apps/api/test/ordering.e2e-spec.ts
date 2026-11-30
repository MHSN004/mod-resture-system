import { EventsService, type BranchEvent } from '../src/events/events.service';
import { bearer, createPlan, createTestApp, login, signupOwner, SUPER_ADMIN, type TestCtx } from './helpers';

/** Menu, branch prices, tables/QR, POS orders, kitchen flow, voids, cancels and customer QR ordering. */
describe('ordering (e2e)', () => {
  let ctx: TestCtx;
  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let other: Awaited<ReturnType<typeof signupOwner>>;
  let branchId: string;
  let kitchenToken: string;
  let waiterToken: string;
  let burgerId: string;
  let friesId: string;
  let regularId: string;
  let largeId: string;
  let tables: { id: string; label: string; qrToken: string }[];
  let dineInId: string;
  let takeawayId: string;
  const events: BranchEvent[] = [];

  const auth = () => bearer(owner.accessToken);

  beforeAll(async () => {
    ctx = await createTestApp();
    const admin = await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await createPlan(ctx, admin.accessToken, { code: 'PRO', monthlyPriceRupees: 9000, maxBranches: 3, maxStaff: 10 });
    owner = await signupOwner(ctx, 'Burger Hub');
    other = await signupOwner(ctx, 'Other Place');

    branchId = (
      await ctx.http().post('/branches').set(auth()).send({ name: 'Gulberg', code: 'GLB', city: 'Lahore', taxBps: 1600, serviceChargeBps: 500 }).expect(201)
    ).body.id;

    for (const [role, email] of [['KITCHEN', 'k@hub.pk'], ['WAITER', 'w@hub.pk']] as const) {
      await ctx.http().post('/staff').set(auth()).send({ name: role, email, password: 'password-123', role, branchIds: [branchId] }).expect(201);
    }
    kitchenToken = (await login(ctx, 'k@hub.pk', 'password-123')).accessToken;
    waiterToken = (await login(ctx, 'w@hub.pk', 'password-123')).accessToken;

    ctx.app.get(EventsService).forBranch(owner.orgId, branchId).subscribe((e) => events.push(e));
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('owner builds the menu with modifiers; manager-level roles cannot edit the main menu', async () => {
    const cat = await ctx.http().post('/menu/categories').set(auth()).send({ name: 'Burgers' }).expect(201);
    const group = await ctx
      .http()
      .post('/menu/modifier-groups')
      .set(auth())
      .send({ name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Regular' }, { name: 'Large', priceDelta: 150 }] })
      .expect(201);
    regularId = group.body.options.find((o: { name: string }) => o.name === 'Regular').id;
    largeId = group.body.options.find((o: { name: string }) => o.name === 'Large').id;
    expect(group.body.options.find((o: { name: string }) => o.name === 'Large').priceDelta).toBe(15_000);

    burgerId = (
      await ctx.http().post('/menu/items').set(auth()).send({ categoryId: cat.body.id, name: 'Zinger', price: 650, modifierGroupIds: [group.body.id] }).expect(201)
    ).body.id;
    friesId = (await ctx.http().post('/menu/items').set(auth()).send({ categoryId: cat.body.id, name: 'Fries', price: 250 }).expect(201)).body.id;

    await ctx.http().post('/menu/categories').set(bearer(waiterToken)).send({ name: 'Nope' }).expect(403);
    await ctx.http().post('/menu/items').set(auth()).send({ categoryId: cat.body.id, name: 'Bad', price: 1.234 }).expect(400);
  });

  it('branch price override shows in the branch menu', async () => {
    await ctx.http().put(`/branches/${branchId}/menu/${friesId}`).set(auth()).send({ priceOverride: 300 }).expect(200);
    const menu = await ctx.http().get(`/branches/${branchId}/menu`).set(bearer(waiterToken)).expect(200);
    const fries = menu.body[0].items.find((i: { id: string }) => i.id === friesId);
    expect(fries).toMatchObject({ basePrice: 25_000, price: 30_000, priceOverridden: true, available: true });
  });

  it('creates tables in bulk with unique QR tokens', async () => {
    await ctx.http().post(`/branches/${branchId}/tables/bulk`).set(auth()).send({ prefix: 'T', from: 1, to: 3 }).expect(201);
    const floor = await ctx.http().get(`/branches/${branchId}/floor`).set(bearer(waiterToken)).expect(200);
    tables = floor.body.tables;
    expect(tables.map((t) => t.label)).toEqual(['T1', 'T2', 'T3']);
    expect(new Set(tables.map((t) => t.qrToken)).size).toBe(3);
  });

  it('POS dine-in order: prices from branch menu, service charge then tax, daily number', async () => {
    const res = await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(bearer(waiterToken))
      .send({
        type: 'DINE_IN',
        source: 'WAITER',
        tableId: tables[0]!.id,
        guests: 3,
        items: [
          { menuItemId: burgerId, quantity: 2, modifierOptionIds: [largeId], note: 'extra spicy' },
          { menuItemId: friesId, quantity: 1 },
        ],
      })
      .expect(201);
    dineInId = res.body.id;
    // (650+150)×2 + 300 = 1,900 → service 5% = 95 → tax 16% of 1,995 = 319.20 → 2,314.20
    expect(res.body).toMatchObject({ orderNumber: 1, status: 'IN_KITCHEN', subtotal: 190_000, serviceCharge: 9_500, tax: 31_920, total: 231_420 });
    expect(res.body.items[0].modifiers[0]).toMatchObject({ groupName: 'Size', optionName: 'Large', priceDelta: 15_000 });

    const floor = await ctx.http().get(`/branches/${branchId}/floor`).set(auth()).expect(200);
    expect(floor.body.tables[0]).toMatchObject({ status: 'OCCUPIED', activeOrder: { id: dineInId } });
    expect(events.some((e) => e.type === 'order.created' && e.orderId === dineInId)).toBe(true);
  });

  it('rejects a second order on a busy table and invalid modifier choices', async () => {
    const busy = await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(auth())
      .send({ type: 'DINE_IN', tableId: tables[0]!.id, items: [{ menuItemId: friesId, quantity: 1 }] })
      .expect(409);
    expect(busy.body.code).toBe('TABLE_BUSY');

    await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(auth())
      .send({ type: 'TAKEAWAY', items: [{ menuItemId: burgerId, quantity: 1 }] })
      .expect(400); // size is required
    await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(auth())
      .send({ type: 'TAKEAWAY', items: [{ menuItemId: burgerId, quantity: 1, modifierOptionIds: [regularId, largeId] }] })
      .expect(400); // only one size
    await ctx.http().post(`/branches/${branchId}/orders`).set(auth()).send({ type: 'DELIVERY', items: [{ menuItemId: friesId, quantity: 1 }] }).expect(400);
  });

  it('takeaway has no service charge', async () => {
    const res = await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(auth())
      .send({ type: 'TAKEAWAY', customerName: 'Ali', items: [{ menuItemId: burgerId, quantity: 1, modifierOptionIds: [regularId] }] })
      .expect(201);
    takeawayId = res.body.id;
    expect(res.body).toMatchObject({ orderNumber: 2, serviceCharge: 0, subtotal: 65_000, tax: 10_400, total: 75_400 });
  });

  it('delivery adds the fee after tax', async () => {
    const res = await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(auth())
      .send({ type: 'DELIVERY', customerPhone: '03001112233', deliveryAddress: 'House 1, Street 2, DHA', deliveryFee: 150, items: [{ menuItemId: friesId, quantity: 2 }] })
      .expect(201);
    expect(res.body).toMatchObject({ subtotal: 60_000, tax: 9_600, deliveryFee: 15_000, total: 84_600, deliveryStatus: 'PENDING' });
  });

  it('kitchen flow: kitchen prepares, floor serves; order status follows the items', async () => {
    const queue = await ctx.http().get(`/branches/${branchId}/kitchen`).set(bearer(kitchenToken)).expect(200);
    expect(queue.body.map((t: { id: string }) => t.id)).toContain(dineInId);
    expect(queue.body.find((t: { id: string }) => t.id === dineInId).items[0].modifiers).toEqual(['Size: Large']);
    await ctx.http().get(`/branches/${branchId}/kitchen`).set(bearer(waiterToken)).expect(403);

    const ready = await ctx.http().post(`/orders/${dineInId}/bump`).set(bearer(kitchenToken)).send({ status: 'READY' }).expect(200);
    expect(ready.body.status).toBe('READY');
    await ctx.http().post(`/orders/${dineInId}/bump`).set(bearer(kitchenToken)).send({ status: 'SERVED' }).expect(403);

    const served = await ctx.http().post(`/orders/${dineInId}/bump`).set(bearer(waiterToken)).send({ status: 'SERVED' }).expect(200);
    expect(served.body.status).toBe('SERVED');

    const more = await ctx.http().post(`/orders/${dineInId}/items`).set(bearer(waiterToken)).send({ items: [{ menuItemId: friesId, quantity: 1 }] }).expect(201);
    expect(more.body.status).toBe('IN_KITCHEN');
    expect(more.body.subtotal).toBe(220_000);

    const item = more.body.items[more.body.items.length - 1];
    const prep = await ctx.http().patch(`/orders/${dineInId}/items/${item.id}/status`).set(bearer(kitchenToken)).send({ status: 'PREPARING' }).expect(200);
    expect(prep.body.items.find((i: { id: string }) => i.id === item.id).kitchenStatus).toBe('PREPARING');
    await ctx.http().patch(`/orders/${dineInId}/items/${item.id}/status`).set(bearer(kitchenToken)).send({ status: 'SERVED' }).expect(400);
  });

  it('only managers/owners can void items and cancel orders', async () => {
    const order = await ctx.http().get(`/orders/${dineInId}`).set(auth()).expect(200);
    const fries = order.body.items[order.body.items.length - 1];
    await ctx.http().post(`/orders/${dineInId}/items/${fries.id}/void`).set(bearer(waiterToken)).send({ reason: 'Mistake' }).expect(403);
    const voided = await ctx.http().post(`/orders/${dineInId}/items/${fries.id}/void`).set(auth()).send({ reason: 'Mistake' }).expect(200);
    expect(voided.body.subtotal).toBe(190_000);
    expect(voided.body.status).toBe('SERVED');

    const cancelled = await ctx.http().post(`/orders/${takeawayId}/cancel`).set(auth()).send({ reason: 'Customer left' }).expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    await ctx.http().post(`/orders/${takeawayId}/items`).set(auth()).send({ items: [{ menuItemId: friesId, quantity: 1 }] }).expect(400);
  });

  it('sold-out items cannot be ordered and are hidden from the QR menu', async () => {
    await ctx.http().put(`/branches/${branchId}/menu/${friesId}`).set(auth()).send({ isAvailable: false }).expect(200);
    await ctx.http().post(`/branches/${branchId}/orders`).set(auth()).send({ type: 'TAKEAWAY', items: [{ menuItemId: friesId, quantity: 1 }] }).expect(400);
    const pub = await ctx.http().get(`/public/t/${tables[1]!.qrToken}`).expect(200);
    expect(pub.body.restaurant.name).toBe('Burger Hub');
    expect(pub.body.table.label).toBe('T2');
    expect(pub.body.menu[0].items.map((i: { id: string }) => i.id)).toEqual([burgerId]);
    await ctx.http().put(`/branches/${branchId}/menu/${friesId}`).set(auth()).send({ isAvailable: true }).expect(200);
  });

  it('customer QR order waits for staff approval before reaching the kitchen', async () => {
    const token = tables[1]!.qrToken;
    const placed = await ctx
      .http()
      .post(`/public/t/${token}/orders`)
      .send({ customerName: 'Sara', items: [{ menuItemId: burgerId, quantity: 1, modifierOptionIds: [regularId] }] })
      .expect(201);
    expect(placed.body).toMatchObject({ status: 'OPEN', total: 0 });
    expect(placed.body.items[0].status).toBe('WAITING_APPROVAL');
    expect(events.some((e) => e.type === 'qr.pending' && e.orderId === placed.body.id)).toBe(true);

    const queue = await ctx.http().get(`/branches/${branchId}/kitchen`).set(bearer(kitchenToken)).expect(200);
    expect(queue.body.map((t: { id: string }) => t.id)).not.toContain(placed.body.id);

    const list = await ctx.http().get(`/branches/${branchId}/orders?status=OPEN`).set(bearer(waiterToken)).expect(200);
    expect(list.body[0]).toMatchObject({ id: placed.body.id, source: 'QR', pendingApproval: 1 });

    const accepted = await ctx.http().post(`/orders/${placed.body.id}/accept`).set(bearer(waiterToken)).expect(200);
    expect(accepted.body.status).toBe('IN_KITCHEN');
    expect(accepted.body.total).toBe(65_000 + 3_250 + 10_920); // 5% service, 16% tax

    // Customer adds fries: needs approval again, billed only once accepted.
    const more = await ctx.http().post(`/public/t/${token}/orders`).send({ items: [{ menuItemId: friesId, quantity: 1 }] }).expect(201);
    expect(more.body.id).toBe(placed.body.id);
    expect(more.body.items.find((i: { name: string }) => i.name === 'Fries').status).toBe('WAITING_APPROVAL');
    const pending = (await ctx.http().get(`/orders/${placed.body.id}`).set(bearer(waiterToken)).expect(200)).body.items.find(
      (i: { needsApproval: boolean }) => i.needsApproval,
    );
    await ctx.http().post(`/orders/${placed.body.id}/items/${pending.id}/reject`).set(bearer(waiterToken)).expect(200);
    const current = await ctx.http().get(`/public/t/${token}/order`).expect(200);
    expect(current.body.items.map((i: { name: string }) => i.name)).toEqual(['Zinger']);

    await ctx.http().get('/public/t/not-a-real-token-123456').expect(404);
  });

  it('rotating a QR token invalidates the old printed code', async () => {
    const old = tables[2]!.qrToken;
    const rotated = await ctx.http().post(`/branches/${branchId}/tables/${tables[2]!.id}/rotate-qr`).set(auth()).expect(201);
    expect(rotated.body.qrToken).not.toBe(old);
    await ctx.http().get(`/public/t/${old}`).expect(404);
    await ctx.http().get(`/public/t/${rotated.body.qrToken}`).expect(200);
  });

  it('another restaurant cannot read or touch these orders; the event stream needs auth', async () => {
    await ctx.http().get(`/orders/${dineInId}`).set(bearer(other.accessToken)).expect(404);
    await ctx.http().post(`/orders/${dineInId}/cancel`).set(bearer(other.accessToken)).send({ reason: 'hack' }).expect(404);
    await ctx.http().get(`/branches/${branchId}/menu`).set(bearer(other.accessToken)).expect(404);
    await ctx.http().get(`/branches/${branchId}/events`).expect(401);
  });
});
