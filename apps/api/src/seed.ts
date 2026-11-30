/**
 * Demo data for trying the system: `pnpm --filter @mrs/api build && pnpm --filter @mrs/api db:seed`.
 * Creates example plans (only if none exist), one demo restaurant with a branch, menu, tables,
 * staff and inventory. Safe to run twice. Refuses to run in production unless ALLOW_DEMO_SEED=true.
 */
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { hashPassword } from './auth/password';
import { seedActivity } from './seed-activity';

const prisma = new PrismaClient();
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo@12345';
const rs = (rupees: number) => rupees * 100;
const token = () => randomBytes(18).toString('base64url');

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Refusing to seed demo data in production (set ALLOW_DEMO_SEED=true to override).');
  }

  if ((await prisma.plan.count()) === 0) {
    await prisma.plan.createMany({
      data: [
        { code: 'STARTER', name: 'Starter', monthlyPrice: rs(5000), maxBranches: 1, maxStaff: 8, trialDays: 14, sortOrder: 1, description: 'One branch, everything included.' },
        { code: 'GROWTH', name: 'Growth', monthlyPrice: rs(9000), maxBranches: 3, maxStaff: 25, trialDays: 14, sortOrder: 2, description: 'For restaurants with a few branches.' },
        { code: 'CHAIN', name: 'Chain', monthlyPrice: rs(15000), maxBranches: 10, maxStaff: 100, trialDays: 14, sortOrder: 3, description: 'For chains and franchises.' },
      ],
    });
    console.log('Created example plans (edit them in the super admin panel).');
  }

  if (await prisma.organization.findUnique({ where: { slug: 'demo-grill' } })) {
    console.log('Demo restaurant already exists. Nothing to do.');
    return;
  }

  const plan = await prisma.plan.findFirstOrThrow({ where: { isActive: true }, orderBy: { maxBranches: 'desc' } });
  const passwordHash = await hashPassword(PASSWORD);

  const orgId = await prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.create({ data: { name: 'Demo Grill', slug: 'demo-grill', phone: '03001234567', ntn: '1234567-8' } });
      await tx.subscription.create({ data: { organizationId: org.id, planId: plan.id, status: 'TRIAL', currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
      const branch = await tx.branch.create({
        data: { organizationId: org.id, name: 'Gulberg', code: 'GLB', city: 'Lahore', address: 'Main Boulevard, Gulberg III', phone: '04235761234', taxBps: 1600, serviceChargeBps: 500 },
      });
      const karachi = await tx.branch.create({
        data: { organizationId: org.id, name: 'DHA Phase 6', code: 'KHI', city: 'Karachi', address: 'Khayaban-e-Shahbaz, DHA 6', phone: '02135345678', taxBps: 1300, serviceChargeBps: 0 },
      });

      await tx.user.create({ data: { organizationId: org.id, name: 'Demo Owner', email: 'owner@demo.pk', passwordHash, role: 'OWNER' } });
      for (const [role, name, email] of [
        ['MANAGER', 'Maryam Manager', 'manager@demo.pk'],
        ['CASHIER', 'Kamran Cashier', 'cashier@demo.pk'],
        ['WAITER', 'Waqas Waiter', 'waiter@demo.pk'],
        ['KITCHEN', 'Kashif Kitchen', 'kitchen@demo.pk'],
      ] as const) {
        await tx.user.create({
          data: { organizationId: org.id, name, email, passwordHash, role, branches: { create: { branchId: branch.id, organizationId: org.id } } },
        });
      }
      for (const [role, name, email] of [
        ['MANAGER', 'Sana Manager', 'manager.khi@demo.pk'],
        ['CASHIER', 'Bilal Cashier', 'cashier.khi@demo.pk'],
        ['WAITER', 'Junaid Waiter', 'waiter.khi@demo.pk'],
        ['KITCHEN', 'Rehan Kitchen', 'kitchen.khi@demo.pk'],
      ] as const) {
        await tx.user.create({
          data: { organizationId: org.id, name, email, passwordHash, role, branches: { create: { branchId: karachi.id, organizationId: org.id } } },
        });
      }

      const spice = await tx.modifierGroup.create({
        data: {
          organizationId: org.id,
          name: 'Spice level',
          minSelect: 1,
          maxSelect: 1,
          options: { create: ['Mild', 'Medium', 'Hot'].map((name, sortOrder) => ({ name, sortOrder, organizationId: org.id })) },
        },
      });
      const size = await tx.modifierGroup.create({
        data: {
          organizationId: org.id,
          name: 'Size',
          minSelect: 1,
          maxSelect: 1,
          options: {
            create: [
              { name: 'Half', priceDelta: 0, sortOrder: 0, organizationId: org.id },
              { name: 'Full', priceDelta: rs(900), sortOrder: 1, organizationId: org.id },
            ],
          },
        },
      });
      const extras = await tx.modifierGroup.create({
        data: {
          organizationId: org.id,
          name: 'Extras',
          minSelect: 0,
          maxSelect: 3,
          options: {
            create: [
              { name: 'Extra cheese', priceDelta: rs(120), sortOrder: 0, organizationId: org.id },
              { name: 'Raita', priceDelta: rs(80), sortOrder: 1, organizationId: org.id },
              { name: 'Salad', priceDelta: rs(100), sortOrder: 2, organizationId: org.id },
            ],
          },
        },
      });

      const menu: [string, [string, number, string[]][]][] = [
        ['BBQ', [['Chicken Tikka', 650, [spice.id]], ['Seekh Kabab (4 pcs)', 900, [spice.id, extras.id]], ['Malai Boti', 950, [extras.id]]]],
        ['Karahi', [['Chicken Karahi', 1400, [size.id, spice.id]], ['Mutton Karahi', 2600, [size.id, spice.id]]]],
        ['Rice & Bread', [['Chicken Biryani', 550, [extras.id]], ['Roghni Naan', 80, []], ['Garlic Naan', 120, []]]],
        ['Drinks', [['Mint Margarita', 350, []], ['Soft Drink', 150, []], ['Doodh Patti Chai', 120, []]]],
      ];
      const itemIds = new Map<string, string>();
      for (const [ci, [catName, items]] of menu.entries()) {
        const cat = await tx.menuCategory.create({ data: { organizationId: org.id, name: catName, sortOrder: ci } });
        for (const [ii, [name, price, groups]] of items.entries()) {
          const item = await tx.menuItem.create({
            data: {
              organizationId: org.id,
              categoryId: cat.id,
              name,
              basePrice: rs(price),
              sortOrder: ii,
              modifierGroups: { create: groups.map((modifierGroupId, sortOrder) => ({ modifierGroupId, sortOrder, organizationId: org.id })) },
            },
          });
          itemIds.set(name, item.id);
        }
      }

      const hall = await tx.diningArea.create({ data: { organizationId: org.id, branchId: branch.id, name: 'Main hall', sortOrder: 0 } });
      const family = await tx.diningArea.create({ data: { organizationId: org.id, branchId: branch.id, name: 'Family hall', sortOrder: 1 } });
      const khiHall = await tx.diningArea.create({ data: { organizationId: org.id, branchId: karachi.id, name: 'Main hall', sortOrder: 0 } });
      for (let n = 1; n <= 6; n++) {
        await tx.diningTable.create({
          data: { organizationId: org.id, branchId: karachi.id, label: `T${n}`, seats: 4, diningAreaId: khiHall.id, qrToken: token() },
        });
      }
      for (let n = 1; n <= 8; n++) {
        await tx.diningTable.create({
          data: { organizationId: org.id, branchId: branch.id, label: `T${n}`, seats: n <= 4 ? 4 : 6, diningAreaId: n <= 4 ? hall.id : family.id, qrToken: token() },
        });
      }

      const chicken = await tx.ingredient.create({ data: { organizationId: org.id, name: 'Chicken', unit: 'KG' } });
      const rice = await tx.ingredient.create({ data: { organizationId: org.id, name: 'Basmati rice', unit: 'KG' } });
      const flour = await tx.ingredient.create({ data: { organizationId: org.id, name: 'Flour', unit: 'KG' } });
      for (const [ing, qty, low] of [
        [chicken, 25, 5],
        [rice, 40, 8],
        [flour, 30, 5],
      ] as const) {
        for (const b of [branch, karachi]) {
          await tx.branchStock.create({ data: { organizationId: org.id, branchId: b.id, ingredientId: ing.id, quantity: qty, lowStockLevel: low } });
          await tx.stockMovement.create({ data: { organizationId: org.id, branchId: b.id, ingredientId: ing.id, type: 'PURCHASE', quantity: qty, note: 'Opening stock' } });
        }
      }
      const recipes: [string, string, number][] = [
        ['Chicken Tikka', chicken.id, 0.25],
        ['Chicken Karahi', chicken.id, 0.5],
        ['Chicken Biryani', chicken.id, 0.15],
        ['Chicken Biryani', rice.id, 0.2],
        ['Roghni Naan', flour.id, 0.12],
        ['Garlic Naan', flour.id, 0.12],
      ];
      for (const [item, ingredientId, quantity] of recipes) {
        await tx.recipeLine.create({ data: { organizationId: org.id, menuItemId: itemIds.get(item)!, ingredientId, quantity } });
      }
      return org.id;
    },
    { timeout: 60_000 },
  );

  const stats = await seedActivity(prisma, orgId);
  console.log(`Demo activity: ${stats.paid} paid orders over 14 days, ${stats.cancelled} cancelled, ${stats.live} live orders, ${stats.expenses} expenses.`);

  console.log(`Demo restaurant created. Sign in with owner@demo.pk (staff: manager@, cashier@, waiter@, kitchen@demo.pk for Lahore; manager.khi@, cashier.khi@, waiter.khi@, kitchen.khi@demo.pk for Karachi), password ${PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
