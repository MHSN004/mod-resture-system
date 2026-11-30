-- Row-Level Security: second layer of tenant isolation. Idempotent; applied by `pnpm db:deploy`
-- after integrity.sql.
--
-- How the API uses it (see src/prisma/prisma.service.ts → withTenant):
--   BEGIN;
--   SET LOCAL ROLE app_rls;
--   SELECT set_config('app.org_id', '<organization uuid>', true);
--   ... tenant queries ...
--   COMMIT;
-- Even a query that forgets its organization filter cannot read or write another tenant.
-- Platform work (login, super admin, migrations) runs on the owner connection without SET ROLE.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rls') THEN
    CREATE ROLE app_rls NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

-- The connecting (owner) user must be able to SET ROLE app_rls.
DO $$
BEGIN
  EXECUTE format('GRANT app_rls TO %I', current_user);
END $$;

GRANT USAGE ON SCHEMA public TO app_rls;

-- Current tenant, or NULL when unset (NULL never matches, so nothing is visible).
CREATE OR REPLACE FUNCTION app_current_org() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.org_id', true), '')::uuid
$$;
GRANT EXECUTE ON FUNCTION app_current_org() TO app_rls;

-- ───────────── Grants ─────────────

-- Read-only reference data for tenants.
GRANT SELECT ON plans TO app_rls;

-- Tenant tables with full CRUD.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, branch_members, branches,
  menu_categories, menu_items, branch_menu_items,
  modifier_groups, modifier_options, menu_item_modifier_groups,
  dining_areas, dining_tables, order_counters,
  orders, order_items, order_item_modifiers,
  expenses, ingredients, branch_stocks, recipe_lines
TO app_rls;

-- Tenants can read/update their own organization profile, read their subscription,
-- and submit (not approve) subscription payments.
GRANT SELECT, UPDATE ON organizations TO app_rls;
GRANT SELECT ON subscriptions TO app_rls;
GRANT SELECT, INSERT ON subscription_payments TO app_rls;

-- Append-only from the tenant's side.
GRANT SELECT, INSERT ON payments, audit_logs, stock_movements TO app_rls;

-- Refresh tokens are handled only on the owner connection (auth flow).
REVOKE ALL ON refresh_tokens FROM app_rls;

-- ───────────── Policies ─────────────

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'branch_members', 'branches',
    'menu_categories', 'menu_items', 'branch_menu_items',
    'modifier_groups', 'modifier_options', 'menu_item_modifier_groups',
    'dining_areas', 'dining_tables', 'order_counters',
    'orders', 'order_items', 'order_item_modifiers',
    'payments', 'audit_logs', 'subscriptions', 'subscription_payments',
    'expenses', 'ingredients', 'branch_stocks', 'stock_movements', 'recipe_lines'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO app_rls
         USING (organization_id = app_current_org())
         WITH CHECK (organization_id = app_current_org())', t);
    -- Owner connection (table owner / migrations / platform admin) keeps full access.
    EXECUTE format('DROP POLICY IF EXISTS owner_bypass ON %I', t);
    EXECUTE format(
      'CREATE POLICY owner_bypass ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
  END LOOP;
END $$;

-- organizations: the tenant key is the primary key itself.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON organizations;
CREATE POLICY tenant_isolation ON organizations TO app_rls
  USING (id = app_current_org()) WITH CHECK (id = app_current_org());
DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS owner_bypass ON organizations';
  EXECUTE format('CREATE POLICY owner_bypass ON organizations TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- users: a tenant must never see platform super admins (organization_id IS NULL) — covered by
-- the policy above, since NULL = uuid is never true.
