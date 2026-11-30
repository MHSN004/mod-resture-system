# Restaurant System (mod-resture-system)

Multi-tenant, multi-branch restaurant SaaS for Pakistan: POS counter billing, QR table ordering and
kitchen display, with PKR money and JazzCash/Easypaisa payment methods.

See [docs/architecture.md](docs/architecture.md) for the tenancy model, security layers, money rules and phases.

## Monorepo

| Path | What |
|---|---|
| `apps/api` | NestJS API + Prisma (PostgreSQL). Deployed to Railway. |
| `apps/web` | Next.js + Tailwind. Owner, manager, cashier, waiter and kitchen screens. Deployed to Vercel. |
| `packages/shared-types` | Roles, permissions, enums and money helpers shared by API and web. |

## Local development

```bash
pnpm install
cp .env.example apps/api/.env     # fill in values
pnpm db:deploy                    # schema + integrity rules + RLS
pnpm build
pnpm --filter @mrs/api start      # http://localhost:3001/health
pnpm --filter @mrs/web dev        # http://localhost:3000
```

## Tests

`pnpm --filter @mrs/api test`. CI runs build, typecheck, schema deploy against Postgres 16, tests, and a
Docker build of the API on every push.
