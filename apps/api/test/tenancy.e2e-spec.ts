import { bearer, createPlan, createTestApp, login, signupOwner, SUPER_ADMIN, type TestCtx } from './helpers';

/**
 * Tenant isolation, plan limits, branch scoping, subscription approval and soft restriction.
 * Tests run in order and share state.
 */
describe('tenancy (e2e)', () => {
  let ctx: TestCtx;
  let adminToken: string;
  let planId: string;
  let a: Awaited<ReturnType<typeof signupOwner>>;
  let b: Awaited<ReturnType<typeof signupOwner>>;
  let branchA: string;
  let branchB: string;
  let managerToken: string;
  let waiterId: string;
  let waiterToken: string;

  const branchBody = (code: string) => ({ name: `Branch ${code}`, code, city: 'Karachi', taxBps: 1600, serviceChargeBps: 500 });

  beforeAll(async () => {
    ctx = await createTestApp();
    adminToken = (await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
    planId = (await createPlan(ctx, adminToken, { code: 'STARTER', monthlyPriceRupees: 5000, maxBranches: 1, maxStaff: 2 })).id;
    a = await signupOwner(ctx, 'Alpha Foods');
    b = await signupOwner(ctx, 'Bravo Eats');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('owner creates a branch, then hits the plan branch limit', async () => {
    const res = await ctx.http().post('/branches').set(bearer(a.accessToken)).send(branchBody('ALP')).expect(201);
    branchA = res.body.id;
    expect(res.body.organizationId).toBe(a.orgId);

    const limit = await ctx.http().post('/branches').set(bearer(a.accessToken)).send(branchBody('AL2')).expect(403);
    expect(limit.body.code).toBe('PLAN_LIMIT');

    branchB = (await ctx.http().post('/branches').set(bearer(b.accessToken)).send(branchBody('BRV')).expect(201)).body.id;
  });

  it('one restaurant never sees another restaurant’s branches', async () => {
    const list = await ctx.http().get('/branches').set(bearer(a.accessToken)).expect(200);
    expect(list.body.map((x: { id: string }) => x.id)).toEqual([branchA]);
    await ctx.http().get(`/branches/${branchB}`).set(bearer(a.accessToken)).expect(404);
    await ctx.http().patch(`/branches/${branchB}`).set(bearer(a.accessToken)).send({ name: 'Hacked' }).expect(404);
  });

  it('RLS hides other tenants even when a query has no organization filter', async () => {
    const rows = await ctx.prisma.withTenant(a.orgId, (tx) => tx.branch.findMany());
    expect(rows.map((r) => r.id)).toEqual([branchA]);

    await expect(
      ctx.prisma.withTenant(a.orgId, (tx) =>
        tx.branch.create({ data: { organizationId: b.orgId, name: 'Sneaky', code: 'SNK', city: 'Lahore' } }),
      ),
    ).rejects.toThrow();

    const updated = await ctx.prisma.withTenant(a.orgId, (tx) =>
      tx.branch.updateMany({ where: { id: branchB }, data: { name: 'Hacked' } }),
    );
    expect(updated.count).toBe(0);
  });

  it('integrity trigger blocks cross-tenant references even on the owner connection', async () => {
    await expect(
      ctx.prisma.diningArea.create({ data: { organizationId: a.orgId, branchId: branchB, name: 'Mixed' } }),
    ).rejects.toThrow(/cross-tenant/);
  });

  it('owner hires a manager for their own branch only', async () => {
    await ctx
      .http()
      .post('/staff')
      .set(bearer(a.accessToken))
      .send({ name: 'Bad Assign', email: 'bad@alpha.pk', password: 'password-123', role: 'CASHIER', branchIds: [branchB] })
      .expect(400);

    const res = await ctx
      .http()
      .post('/staff')
      .set(bearer(a.accessToken))
      .send({ name: 'Maya Manager', email: 'manager@alpha.pk', password: 'password-123', role: 'MANAGER', branchIds: [branchA] })
      .expect(201);
    expect(res.body.branches).toEqual([{ id: branchA, name: 'Branch ALP', code: 'ALP' }]);
    expect(res.body.passwordHash).toBeUndefined();
    managerToken = (await login(ctx, 'manager@alpha.pk', 'password-123')).accessToken;
  });

  it('manager can hire waiters in their branch but not managers, and the staff limit applies', async () => {
    await ctx
      .http()
      .post('/staff')
      .set(bearer(managerToken))
      .send({ name: 'Other Manager', email: 'm2@alpha.pk', password: 'password-123', role: 'MANAGER', branchIds: [branchA] })
      .expect(403);

    const waiter = await ctx
      .http()
      .post('/staff')
      .set(bearer(managerToken))
      .send({ name: 'Wasi Waiter', email: 'waiter@alpha.pk', password: 'password-123', role: 'WAITER', branchIds: [branchA] })
      .expect(201);
    waiterId = waiter.body.id;
    waiterToken = (await login(ctx, 'waiter@alpha.pk', 'password-123')).accessToken;

    const limit = await ctx
      .http()
      .post('/staff')
      .set(bearer(managerToken))
      .send({ name: 'Kamal Kitchen', email: 'kitchen@alpha.pk', password: 'password-123', role: 'KITCHEN', branchIds: [branchA] })
      .expect(403);
    expect(limit.body.code).toBe('PLAN_LIMIT');
  });

  it('role permissions: managers cannot edit branches or see the subscription; waiters cannot manage staff', async () => {
    await ctx.http().patch(`/branches/${branchA}`).set(bearer(managerToken)).send({ name: 'X' }).expect(403);
    await ctx.http().get('/org/subscription').set(bearer(managerToken)).expect(403);
    await ctx.http().get('/admin/organizations').set(bearer(managerToken)).expect(403);
    await ctx.http().get('/staff').set(bearer(waiterToken)).expect(403);

    const mine = await ctx.http().get('/branches').set(bearer(waiterToken)).expect(200);
    expect(mine.body.map((x: { id: string }) => x.id)).toEqual([branchA]);
  });

  it('disabling a staff member blocks their existing access token immediately', async () => {
    await ctx.http().patch(`/staff/${waiterId}`).set(bearer(a.accessToken)).send({ status: 'DISABLED' }).expect(200);
    await ctx.http().get('/branches').set(bearer(waiterToken)).expect(401);
  });

  it('subscription payment: owner submits, super admin approves once', async () => {
    const before = await ctx.http().get('/org/subscription').set(bearer(a.accessToken)).expect(200);
    const trialEnd = new Date(before.body.subscription.currentPeriodEnd).getTime();
    expect(before.body.usage).toEqual({ branches: 1, staff: 2 });

    const pay = await ctx
      .http()
      .post('/org/subscription-payments')
      .set(bearer(a.accessToken))
      .send({ planId, months: 2, method: 'JAZZCASH', reference: 'JC-778899' })
      .expect(201);
    expect(pay.body.amount).toBe(1_000_000); // Rs 5,000 × 2 months, in paisa
    expect(pay.body.status).toBe('PENDING');

    await ctx
      .http()
      .post('/org/subscription-payments')
      .set(bearer(a.accessToken))
      .send({ planId, months: 1, method: 'EASYPAISA', reference: 'EP-1' })
      .expect(400);

    const pending = await ctx.http().get('/admin/subscription-payments?status=PENDING').set(bearer(adminToken)).expect(200);
    expect(pending.body.map((p: { id: string }) => p.id)).toEqual([pay.body.id]);

    const approved = await ctx
      .http()
      .post(`/admin/subscription-payments/${pay.body.id}/approve`)
      .set(bearer(adminToken))
      .send({ note: 'Received' })
      .expect(200);
    expect(approved.body.subscription.status).toBe('ACTIVE');
    expect(new Date(approved.body.subscription.currentPeriodEnd).getTime()).toBeGreaterThan(trialEnd);

    await ctx.http().post(`/admin/subscription-payments/${pay.body.id}/approve`).set(bearer(adminToken)).send({}).expect(409);
  });

  it('expired subscription is a soft restriction: reads work, creating is blocked', async () => {
    await ctx.prisma.subscription.update({
      where: { organizationId: b.orgId },
      data: { currentPeriodEnd: new Date(Date.now() - 60_000) },
    });
    await ctx.http().get('/branches').set(bearer(b.accessToken)).expect(200);
    const blocked = await ctx
      .http()
      .post('/staff')
      .set(bearer(b.accessToken))
      .send({ name: 'Late Hire', email: 'late@bravo.pk', password: 'password-123', role: 'CASHIER', branchIds: [branchB] })
      .expect(402);
    expect(blocked.body.code).toBe('SUBSCRIPTION_INACTIVE');
  });

  it('suspending a restaurant locks out its users at once', async () => {
    await ctx
      .http()
      .patch(`/admin/organizations/${b.orgId}/status`)
      .set(bearer(adminToken))
      .send({ status: 'SUSPENDED', reason: 'Unpaid' })
      .expect(200);
    await ctx.http().get('/branches').set(bearer(b.accessToken)).expect(403);
    await ctx.http().post('/auth/refresh').send({ refreshToken: b.refreshToken }).expect(401);
  });

  it('audit log is tenant-scoped', async () => {
    const res = await ctx.http().get('/audit').set(bearer(a.accessToken)).expect(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((r: { organizationId: string }) => r.organizationId === a.orgId)).toBe(true);
    expect(res.body.map((r: { action: string }) => r.action)).toEqual(
      expect.arrayContaining(['branch.create', 'staff.create', 'staff.disable', 'subscription.approve']),
    );
  });
});
