import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { env } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';

export const SUPER_ADMIN = { email: 'admin@platform.test', password: 'super-admin-password-123' };

const TABLES = [
  'audit_logs',
  'stock_movements',
  'branch_stocks',
  'recipe_lines',
  'ingredients',
  'expenses',
  'payments',
  'order_item_modifiers',
  'order_items',
  'orders',
  'order_counters',
  'dining_tables',
  'dining_areas',
  'menu_item_modifier_groups',
  'modifier_options',
  'modifier_groups',
  'branch_menu_items',
  'menu_items',
  'menu_categories',
  'branch_members',
  'refresh_tokens',
  'users',
  'branches',
  'subscription_payments',
  'subscriptions',
  'organizations',
  'plans',
];

export interface TestCtx {
  app: INestApplication;
  prisma: PrismaService;
  http: () => ReturnType<typeof request>;
}

/** Fresh database + app per test file. The super admin is created on app bootstrap. */
export async function createTestApp(): Promise<TestCtx> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  const prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  setupApp(app, env());
  await app.init();
  return { app, prisma, http: () => request(app.getHttpServer()) };
}

export async function login(ctx: TestCtx, email: string, password: string) {
  const res = await ctx.http().post('/auth/login').send({ email, password }).expect(200);
  return res.body as { accessToken: string; refreshToken: string; user: { id: string; organizationId: string | null } };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let counter = 0;
export async function signupOwner(ctx: TestCtx, name: string) {
  counter += 1;
  const email = `owner${counter}-${name.toLowerCase().replace(/\W/g, '')}@test.pk`;
  const res = await ctx
    .http()
    .post('/auth/signup')
    .send({ restaurantName: name, ownerName: `${name} Owner`, email, password: 'owner-password-1', phone: '03001234567' })
    .expect(201);
  const body = res.body as { accessToken: string; refreshToken: string; user: { id: string; organizationId: string } };
  return { ...body, email, orgId: body.user.organizationId };
}

export async function createPlan(
  ctx: TestCtx,
  adminToken: string,
  plan: { code: string; monthlyPriceRupees: number; maxBranches: number; maxStaff: number; trialDays?: number },
) {
  const res = await ctx
    .http()
    .post('/admin/plans')
    .set(bearer(adminToken))
    .send({ name: plan.code, ...plan })
    .expect(201);
  return res.body as { id: string; monthlyPrice: number };
}
