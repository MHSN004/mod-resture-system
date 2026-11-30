# Restaurant System (mod-resture-system)

Multi-tenant, multi-branch restaurant SaaS for Pakistan: POS counter billing, customer QR table ordering, live
kitchen display, deliveries, inventory with recipes, expenses and profit reports. Money in PKR (stored as paisa),
JazzCash / Easypaisa / bank / card / cash payments.

- **Docs:** [architecture](docs/architecture.md) · [deployment (Railway + Vercel)](docs/deployment.md) · [user guide](docs/user-guide.md)

## Monorepo

| Path | What |
|---|---|
| `apps/api` | NestJS 11 API + Prisma 6 (PostgreSQL with Row-Level Security). Deployed to Railway (Dockerfile). |
| `apps/web` | Next.js 15 + Tailwind 4: every role's screens, super admin panel, customer QR menu. Deployed to Vercel. |
| `packages/shared-types` | Roles, permissions, enums, PKR money helpers and the bill formula shared by API and web. |

## Highlights

- **Tenant isolation in three layers:** API guards, Postgres RLS (`app_rls` role per transaction), cross-tenant
  triggers. Branch staff only reach their branches.
- **Money safety:** integer paisa, one bill formula, DB checks (`total = subtotal − discount + service + tax + delivery`),
  paid orders frozen, payments and stock ledger append-only, refunds as linked rows.
- **Auth:** Argon2id, 15-minute JWT, rotating refresh tokens with reuse detection, instant lockout on disable/suspend.
- **SaaS:** plans fully set by the super admin, trials, manual JazzCash/Easypaisa/bank renewal with approval,
  plan limits, soft restriction after expiry.
- **Live screens:** Server-Sent Events per branch for kitchen, floor and POS.

## Quick start

```bash
pnpm install
cp .env.example apps/api/.env      # fill in values
pnpm db:deploy                     # schema + integrity rules + RLS
pnpm build
pnpm --filter @mrs/api db:seed     # optional demo data (owner@demo.pk / Demo@12345)
pnpm --filter @mrs/api start       # http://localhost:3001/health
pnpm --filter @mrs/web dev         # http://localhost:3000
```

## Tests

`pnpm --filter @mrs/api test` runs end-to-end tests against a real Postgres: auth and token reuse, RLS isolation,
plan limits, permissions, ordering and kitchen flow, QR approval, payments/refunds/receipts, reports math,
inventory deduction and delivery. CI also typechecks every package, builds the web app and the API Docker image,
and runs the demo seed twice.
