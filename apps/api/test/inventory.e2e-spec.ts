import { bearer, createPlan, createTestApp, login, signupOwner, SUPER_ADMIN, type TestCtx } from './helpers';

/** Ingredients, recipes, purchases (with expense), auto deduction on payment, waste, stock count, delivery flow. */
describe('inventory & delivery (e2e)', () => {
  let ctx: TestCtx;
  let owner: Awaited<ReturnType<typeof signupOwner>>;
  let branchId: string;
  let cashier: string;
  let handiId: string;
  let chicken: string;
  let oil: string;
  const auth = () => bearer(owner.accessToken);

  const stockOf = async (id: string) => {
    const s = await ctx.http().get(`/branches/${branchId}/stock`).set(auth()).expect(200);
    return { ...s.body.items.find((i: { ingredientId: string }) => i.ingredientId === id), lowCount: s.body.lowCount };
  };
  const sellHandi = async (qty: number) => {
    const o = await ctx.http().post(`/branches/${branchId}/orders`).set(auth()).send({ type: 'TAKEAWAY', items: [{ menuItemId: handiId, quantity: qty }] }).expect(201);
    await ctx.http().post(`/orders/${o.body.id}/payments`).set(bearer(cashier)).send({ method: 'CASH' }).expect(201);
    return o.body.id as string;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const admin = await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await createPlan(ctx, admin.accessToken, { code: 'PRO', monthlyPriceRupees: 9000, maxBranches: 3, maxStaff: 10 });
    owner = await signupOwner(ctx, 'Handi Ghar');
    branchId = (await ctx.http().post('/branches').set(auth()).send({ name: 'Main', code: 'HG', city: 'Multan' }).expect(201)).body.id;
    await ctx.http().post('/staff').set(auth()).send({ name: 'Cashier Ali', email: 'c@hg.pk', password: 'password-123', role: 'CASHIER', branchIds: [branchId] }).expect(201);
    cashier = (await login(ctx, 'c@hg.pk', 'password-123')).accessToken;
    const cat = await ctx.http().post('/menu/categories').set(auth()).send({ name: 'Handi' }).expect(201);
    handiId = (await ctx.http().post('/menu/items').set(auth()).send({ categoryId: cat.body.id, name: 'Chicken Handi', price: 800 }).expect(201)).body.id;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('owner defines ingredients and a recipe; cashiers have no inventory access', async () => {
    chicken = (await ctx.http().post('/inventory/ingredients').set(auth()).send({ name: 'Chicken', unit: 'KG' }).expect(201)).body.id;
    oil = (await ctx.http().post('/inventory/ingredients').set(auth()).send({ name: 'Cooking Oil', unit: 'L' }).expect(201)).body.id;
    await ctx.http().post('/inventory/ingredients').set(auth()).send({ name: 'Chicken', unit: 'KG' }).expect(409);
    await ctx.http().get('/inventory/ingredients').set(bearer(cashier)).expect(403);

    await ctx
      .http()
      .put(`/menu/items/${handiId}/recipe`)
      .set(auth())
      .send({ lines: [{ ingredientId: chicken, quantity: 0.25 }, { ingredientId: oil, quantity: 0.05 }] })
      .expect(200);
    const recipe = await ctx.http().get(`/menu/items/${handiId}/recipe`).set(auth()).expect(200);
    expect(recipe.body).toEqual(
      expect.arrayContaining([
        { ingredientId: chicken, name: 'Chicken', unit: 'KG', quantity: 0.25 },
        { ingredientId: oil, name: 'Cooking Oil', unit: 'L', quantity: 0.05 },
      ]),
    );
  });

  it('a purchase adds stock and can book an ingredients expense', async () => {
    const p = await ctx
      .http()
      .post(`/branches/${branchId}/stock/movements`)
      .set(auth())
      .send({ ingredientId: chicken, type: 'PURCHASE', quantity: 10, unitCost: 700, recordExpense: true, note: 'Bilal Poultry' })
      .expect(201);
    expect(p.body).toMatchObject({ quantity: 10, unitCost: 70_000, totalCost: 700_000 });
    expect(p.body.expenseId).toBeTruthy();
    await ctx.http().post(`/branches/${branchId}/stock/movements`).set(auth()).send({ ingredientId: oil, type: 'PURCHASE', quantity: 5 }).expect(201);

    const expenses = await ctx.http().get('/expenses').set(auth()).expect(200);
    expect(expenses.body.expenses[0]).toMatchObject({ category: 'INGREDIENTS', amount: 700_000 });

    await ctx.http().post(`/branches/${branchId}/stock/movements`).set(auth()).send({ ingredientId: oil, type: 'WASTE', quantity: -1 }).expect(400);
    await ctx.http().post(`/branches/${branchId}/stock/movements`).set(auth()).send({ ingredientId: oil, type: 'WASTE', quantity: 1, unitCost: 5 }).expect(400);
  });

  it('paying an order deducts recipe ingredients; low-stock alert triggers', async () => {
    await ctx.http().put(`/branches/${branchId}/stock/${chicken}`).set(auth()).send({ lowStockLevel: 9 }).expect(200);
    const orderId = await sellHandi(2);
    expect(await stockOf(chicken)).toMatchObject({ quantity: 9.5, low: false });
    expect((await stockOf(oil)).quantity).toBe(4.9);

    const moves = await ctx.http().get(`/branches/${branchId}/stock/movements?ingredientId=${chicken}`).set(auth()).expect(200);
    expect(moves.body[0]).toMatchObject({ type: 'SALE', quantity: -0.5, orderId });

    await sellHandi(2);
    expect(await stockOf(chicken)).toMatchObject({ quantity: 9, low: true, lowCount: 1 });
  });

  it('waste and physical counts adjust stock through the ledger, which is append-only', async () => {
    await ctx.http().post(`/branches/${branchId}/stock/movements`).set(auth()).send({ ingredientId: oil, type: 'WASTE', quantity: 0.3, note: 'Spilled' }).expect(201);
    expect((await stockOf(oil)).quantity).toBe(4.5);

    const c = await ctx
      .http()
      .post(`/branches/${branchId}/stock/count`)
      .set(auth())
      .send({ counts: [{ ingredientId: chicken, quantity: 8.5 }, { ingredientId: oil, quantity: 4.5 }] })
      .expect(201);
    expect(c.body).toEqual({ counted: 2, adjusted: 1 });
    expect((await stockOf(chicken)).quantity).toBe(8.5);

    const row = await ctx.prisma.stockMovement.findFirstOrThrow({ where: { ingredientId: chicken } });
    await expect(ctx.prisma.stockMovement.update({ where: { id: row.id }, data: { note: 'edit' } })).rejects.toThrow(/append-only/);
  });

  it('delivery: lookup, dispatch needs a rider, delivered + paid leaves the board', async () => {
    const order = await ctx
      .http()
      .post(`/branches/${branchId}/orders`)
      .set(auth())
      .send({ type: 'DELIVERY', customerName: 'Hina', customerPhone: '03211234567', deliveryAddress: 'Flat 4, Gulgasht Colony', deliveryFee: 100, items: [{ menuItemId: handiId, quantity: 1 }] })
      .expect(201);
    const id = order.body.id;

    let board = await ctx.http().get(`/branches/${branchId}/deliveries`).set(bearer(cashier)).expect(200);
    expect(board.body.map((o: { id: string }) => o.id)).toContain(id);

    await ctx.http().patch(`/orders/${id}/delivery`).set(bearer(cashier)).send({ status: 'OUT_FOR_DELIVERY' }).expect(400);
    await ctx.http().patch(`/orders/${id}/delivery`).set(bearer(cashier)).send({ status: 'DELIVERED' }).expect(400);
    const out = await ctx.http().patch(`/orders/${id}/delivery`).set(bearer(cashier)).send({ status: 'OUT_FOR_DELIVERY', riderName: 'Kashif' }).expect(200);
    expect(out.body).toMatchObject({ deliveryStatus: 'OUT_FOR_DELIVERY', riderName: 'Kashif' });
    await ctx.http().patch(`/orders/${id}/delivery`).set(bearer(cashier)).send({ status: 'DELIVERED' }).expect(200);

    board = await ctx.http().get(`/branches/${branchId}/deliveries`).set(bearer(cashier)).expect(200);
    expect(board.body.map((o: { id: string }) => o.id)).toContain(id); // delivered but not yet paid (cash on delivery)
    await ctx.http().post(`/orders/${id}/payments`).set(bearer(cashier)).send({ method: 'CASH', tendered: 1000 }).expect(201);
    board = await ctx.http().get(`/branches/${branchId}/deliveries`).set(bearer(cashier)).expect(200);
    expect(board.body.map((o: { id: string }) => o.id)).not.toContain(id);

    const found = await ctx.http().get(`/branches/${branchId}/customers/lookup?phone=03211234567`).set(bearer(cashier)).expect(200);
    expect(found.body).toMatchObject({ found: true, name: 'Hina', address: 'Flat 4, Gulgasht Colony', paidOrders: 1 });
    const none = await ctx.http().get(`/branches/${branchId}/customers/lookup?phone=03000000000`).set(bearer(cashier)).expect(200);
    expect(none.body).toEqual({ found: false });
  });
});
