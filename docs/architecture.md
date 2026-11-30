# Architecture (Phase 1 · Foundation)

## Product

Multi-tenant SaaS for restaurants in Pakistan (PKR, JazzCash/Easypaisa). One restaurant brand (organization)
has one owner and many branches. Core modules: POS counter billing, QR table ordering, kitchen display.
Inventory and delivery come in later phases.

## Stack

| Layer | Choice | Hosting |
|---|---|---|
| Monorepo | Turborepo + pnpm (`apps/api`, `apps/web`, `packages/shared-types`) | GitHub, CI on every push |
| API | NestJS 11 + Prisma 6 | Railway (Dockerfile) |
| Database | PostgreSQL 16 with Row-Level Security | Railway |
| Web | Next.js 15 (App Router) + Tailwind 4 | Vercel (root directory `apps/web`) |
| Mobile | not in scope yet | — |

## Tenancy model

```
Platform (SUPER_ADMIN)
 └── Organization (tenant, exactly one OWNER)  ── Subscription → Plan
      ├── Menu (categories, items, modifiers)   defined once per organization
      └── Branch × N
           ├── BranchMember (staff ↔ branch)
           ├── BranchMenuItem (availability, price override)
           ├── DiningArea → DiningTable (QR token)
           └── Order → OrderItem → OrderItemModifier
                 └── Payment (append-only, refunds are new rows)
```

| Role | Scope |
|---|---|
| SUPER_ADMIN | Platform: plans, organizations, subscription approvals. No organization. |
| OWNER | Every branch of their organization, including profit reports and subscription. |
| MANAGER | Assigned branches: staff, menu, tables, orders, sales reports. No profit, no subscription. |
| CASHIER | Assigned branches: take orders, collect payments. |
| WAITER | Assigned branches: take orders. |
| KITCHEN | Assigned branches: kitchen display only. |

Permissions live in `packages/shared-types/src/roles.ts` and are shared by API guards and the web UI.

## Tenant isolation (three layers)

1. **API guards** (Phase 2): JWT → role/permission → organization status → branch membership.
2. **Postgres RLS** (`prisma/rls.sql`): tenant requests run through `PrismaService.withTenant(orgId, fn)`,
   which opens a transaction as role `app_rls` with `app.org_id` set. A query that forgets its organization
   filter still cannot see another tenant.
3. **Integrity triggers** (`prisma/integrity.sql`): a child row's `organization_id` must equal its parent's
   (order → branch, item → order, etc.), so a bug cannot stitch two tenants together.

Branch-level access is enforced in the API (layer 1); RLS is keyed on the organization.

## Money rules (locked)

- Integer paisa everywhere; rates in basis points.
- Bill order: `subtotal − discount = net`; service charge on net (dine-in); tax on `net + service charge`.
  Implemented once in `computeBill()` and checked in the database (`orders_total_chk`).
- Orders snapshot item names, prices, modifiers and the branch's tax/service rates when created.
- Once an order is `PAID`, its money columns and status are frozen (trigger).
- Payments are append-only. Split bills = several payments. Refunds = new rows with `is_refund = true`
  linked to the original payment.
- Order numbers restart daily per branch (`order_counters`, Asia/Karachi business day).

## Order flow

`OPEN → IN_KITCHEN → READY → SERVED → PAID`, cancel allowed from `OPEN` / `IN_KITCHEN`.
Each item also has a kitchen status: `PENDING → PREPARING → READY → SERVED` (or `VOID`).

## SaaS subscription (locked)

- **Plans are set by the super admin** (`/admin/plans`): name, monthly price (entered in rupees, stored in
  paisa), max branches, max staff (excluding the owner), trial days, active flag. No prices are hard-coded.
- **Signup** (`POST /auth/signup`) creates the organization, the owner and a `TRIAL` subscription on the chosen
  (or cheapest active) plan for that plan's trial days. Signup is closed until at least one plan is active.
- **Renewal:** the owner pays by JazzCash/Easypaisa/bank outside the app and submits the transaction ID
  (`POST /org/subscription-payments`; amount = plan price × months, computed by the server; one pending payment
  at a time). The super admin approves or rejects. Approval extends from the later of now and the current period
  end (renewing early never loses days) and switches to the paid plan.
- **Expired = soft restriction:** reads and settling existing bills keep working; endpoints marked
  `@RequireActiveSubscription()` (new branches, new staff, later new orders) return `402 SUBSCRIPTION_INACTIVE`.
- **Plan limits** are checked when creating branches and staff (`403 PLAN_LIMIT`).
- **Suspension** by the super admin locks the restaurant's users out immediately and revokes their sessions.

## Auth (locked)

- Argon2id passwords; 15-minute HS256 access JWT; 7-day opaque refresh tokens stored as SHA-256 hashes.
- Each refresh token works once. Reusing a rotated token revokes the whole session family.
- Every request reloads the user, so disabling a user, suspending a restaurant or changing branch
  assignments takes effect immediately. Password change/reset signs out all sessions.
- Global guards in order: rate limit → JWT + live status → permission → active subscription.
- Managers can hire and manage only cashiers, waiters and kitchen staff, and only in their own branches.
  Only the owner creates managers and branches.

## Deployment

- `pnpm db:deploy` = `prisma db push` → `integrity.sql` → `rls.sql`. All three are idempotent.
- Railway runs the same steps on container start (see `apps/api/Dockerfile`), health check `GET /health`.
- Vercel: project root `apps/web`, env `NEXT_PUBLIC_API_URL`.

## Phases

1. ✅ Foundation: monorepo, schema, integrity + RLS, API/web bootstrap, CI
2. ✅ Auth and accounts: Argon2id, JWT + rotating refresh, guards, super admin, plans, signup/trial, branches, staff, subscriptions, audit
3. ✅ Menu, branch prices, tables/QR, POS orders, kitchen flow, live events (SSE), customer QR ordering
4. ✅ Discounts, split payments, cash change, refunds, receipts
5. ✅ Expenses, sales and profit reports, dashboard
6. ✅ Inventory (recipes, auto deduction, stock ledger, counts) and delivery
7. ✅ Web app for every role + customer QR menu + super admin panel
8. ✅ Hardening (security headers, rate limits), demo seed, deployment and user guides

See [deployment.md](deployment.md) and [user-guide.md](user-guide.md).
