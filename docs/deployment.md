# Deployment guide (Railway + Vercel)

The API and database run on **Railway**; the web app runs on **Vercel**. Both deploy automatically from GitHub.

## 1. Railway: database + API

1. Create a Railway project and add a **PostgreSQL** service.
2. Add a service from this GitHub repo (`mod-resture-system`):
   - **Builder:** Dockerfile, path `apps/api/Dockerfile` (build context = repo root).
   - **Health check path:** `/health`
   - On every start the container applies the schema, `integrity.sql` and `rls.sql` (all idempotent), then starts the API.
3. Set variables on the API service:

| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (reference to the Postgres service) |
| `NODE_ENV` | `production` |
| `PORT` | `3001` (or leave Railway's default `PORT`) |
| `JWT_ACCESS_SECRET` | 48+ random characters: `openssl rand -base64 48` |
| `CORS_ORIGIN` | Your web address(es), comma-separated, e.g. `https://app.example.pk,https://mod-resture.vercel.app` |
| `SUPER_ADMIN_EMAIL` | Your platform admin email |
| `SUPER_ADMIN_PASSWORD` | A strong password (12+ characters). Only used to create the first super admin. |
| `API_RATE_LIMIT` | `300` (requests per minute per IP) |
| `LOGIN_RATE_LIMIT` | `10` |
| `QR_ORDER_RATE_LIMIT` | `10` |

4. Generate a public domain for the API service (Settings → Networking). Note it, e.g. `https://mrs-api.up.railway.app`.
5. Open `https://<api-domain>/health` → `{"status":"ok","db":"up"}`.

> The database user Railway provides is the table owner. Tenant requests switch to the restricted `app_rls` role
> inside each transaction (Row-Level Security), so no extra database user is needed.

## 2. Vercel: web app

1. Import the GitHub repo in Vercel.
2. **Root directory:** `apps/web` (Vercel detects Next.js and pnpm workspaces).
3. Environment variable: `NEXT_PUBLIC_API_URL` = the Railway API domain (no trailing slash).
4. Deploy. Add the Vercel domain (and any custom domain) to the API's `CORS_ORIGIN`, then redeploy the API.

## 3. First run

1. Sign in at `https://<web>/login` with `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`.
2. **Plans:** create your plans (price, branches, staff, trial days). Signups stay closed until one plan is active.
3. Restaurants can now sign up at `/signup`. Their trial starts immediately.
4. When a restaurant pays you (JazzCash/Easypaisa/bank) it submits the transaction ID; approve it under
   **Subscription payments**.

### Demo data (optional, not for production)

```bash
pnpm --filter @mrs/api build
DATABASE_URL=... pnpm --filter @mrs/api db:seed
```

Creates example plans (only if none exist) and **Demo Grill** with a branch, menu, add-ons, 8 tables, staff and
inventory. Sign in as `owner@demo.pk`, `manager@demo.pk`, `cashier@demo.pk`, `waiter@demo.pk` or
`kitchen@demo.pk` with password `Demo@12345` (override with `DEMO_PASSWORD`). Refuses to run when
`NODE_ENV=production` unless `ALLOW_DEMO_SEED=true`.

## 4. Operations

- **Backups:** enable Railway's Postgres backups (daily) and test a restore once.
- **Scaling:** live screens use an in-process event bus. Run one API replica; for several replicas, replace
  `EventsService` with Redis pub/sub first.
- **Logs:** Railway service logs. Every change made in the app is also in the activity log (`/app/audit`).
- **Rotating the JWT secret** signs everyone out of the web app within 15 minutes (refresh tokens keep working
  because they are opaque database tokens; revoke them by restarting with a new secret and clearing
  `refresh_tokens` if needed).
- **Thermal printers:** the bill page is sized for 80 mm printers; set the browser's print margins to "None".

## 5. Local development

```bash
pnpm install
cp .env.example apps/api/.env          # fill in DATABASE_URL etc.
pnpm db:deploy                         # schema + integrity rules + RLS
pnpm build
pnpm --filter @mrs/api start           # http://localhost:3001/health
echo "NEXT_PUBLIC_API_URL=http://localhost:3001" > apps/web/.env.local
pnpm --filter @mrs/web dev             # http://localhost:3000
pnpm --filter @mrs/api test            # end-to-end tests against a real Postgres
```
