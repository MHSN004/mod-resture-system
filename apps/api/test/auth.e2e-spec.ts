import { bearer, createPlan, createTestApp, login, signupOwner, SUPER_ADMIN, type TestCtx } from './helpers';

describe('auth (e2e)', () => {
  let ctx: TestCtx;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    adminToken = (await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password)).accessToken;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('bootstraps the super admin from env', async () => {
    const me = await ctx.http().get('/auth/me').set(bearer(adminToken)).expect(200);
    expect(me.body.role).toBe('SUPER_ADMIN');
    expect(me.body.organization).toBeNull();
    expect(me.body.passwordHash).toBeUndefined();
  });

  it('health is public and responses carry security headers', async () => {
    const res = await ctx.http().get('/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('rejects missing and bad tokens', async () => {
    await ctx.http().get('/auth/me').expect(401);
    await ctx.http().get('/auth/me').set(bearer('nope')).expect(401);
  });

  it('closes signup until the super admin creates a plan', async () => {
    await ctx
      .http()
      .post('/auth/signup')
      .send({ restaurantName: 'Early', ownerName: 'Early Bird', email: 'early@test.pk', password: 'password-123' })
      .expect(503);
  });

  it('lets only the super admin manage plans, priced in rupees and stored in paisa', async () => {
    const plan = await createPlan(ctx, adminToken, { code: 'STARTER', monthlyPriceRupees: 5000, maxBranches: 1, maxStaff: 5 });
    expect(plan.monthlyPrice).toBe(500_000);

    const pub = await ctx.http().get('/plans').expect(200);
    expect(pub.body).toHaveLength(1);
    expect(pub.body[0].code).toBe('STARTER');
    expect(pub.body[0].isActive).toBeUndefined(); // public view hides admin fields
  });

  it('signs up an owner with a trial subscription', async () => {
    const owner = await signupOwner(ctx, 'Karachi Grill');
    const me = await ctx.http().get('/auth/me').set(bearer(owner.accessToken)).expect(200);
    expect(me.body.role).toBe('OWNER');
    expect(me.body.organization.subscription.status).toBe('TRIAL');
    expect(new Date(me.body.organization.subscription.currentPeriodEnd).getTime()).toBeGreaterThan(Date.now());

    await ctx.http().post('/admin/plans').set(bearer(owner.accessToken)).send({}).expect(403);
    await ctx
      .http()
      .post('/auth/signup')
      .send({ restaurantName: 'Dup', ownerName: 'Dup Owner', email: owner.email, password: 'password-123' })
      .expect(409);
  });

  it('rejects wrong passwords and validates input', async () => {
    await ctx.http().post('/auth/login').send({ email: SUPER_ADMIN.email, password: 'wrong' }).expect(401);
    await ctx.http().post('/auth/login').send({ email: 'unknown@test.pk', password: 'whatever' }).expect(401);
    const bad = await ctx.http().post('/auth/login').send({ email: 'not-an-email' }).expect(400);
    expect(bad.body.errors.length).toBeGreaterThan(0);
  });

  it('rotates refresh tokens and revokes the whole family on reuse', async () => {
    const first = await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password);

    const r1 = await ctx.http().post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200);
    expect(r1.body.refreshToken).not.toBe(first.refreshToken);
    await ctx.http().get('/auth/me').set(bearer(r1.body.accessToken)).expect(200);

    // Replaying the rotated token = theft signal: it fails and kills the newer token too.
    await ctx.http().post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(401);
    await ctx.http().post('/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401);
  });

  it('logout revokes the session', async () => {
    const s = await login(ctx, SUPER_ADMIN.email, SUPER_ADMIN.password);
    await ctx.http().post('/auth/logout').send({ refreshToken: s.refreshToken }).expect(204);
    await ctx.http().post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
  });

  it('changing the password signs out other sessions', async () => {
    const owner = await signupOwner(ctx, 'Lahore Tikka');
    await ctx
      .http()
      .post('/auth/change-password')
      .set(bearer(owner.accessToken))
      .send({ currentPassword: 'owner-password-1', newPassword: 'owner-password-2' })
      .expect(204);
    await ctx.http().post('/auth/refresh').send({ refreshToken: owner.refreshToken }).expect(401);
    await login(ctx, owner.email, 'owner-password-2');
  });
});
