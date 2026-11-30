-- Integrity rules Prisma cannot express. Idempotent: safe to run on every deploy
-- (after `prisma db push`). Applied by `pnpm db:deploy`.

-- ───────────── CHECK constraints ─────────────

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_total_chk; -- replaced by orders_total_v2_chk

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('plans',               'plans_price_chk',            'monthly_price >= 0 AND max_branches >= 1 AND max_staff >= 0 AND trial_days >= 0'),
    ('subscription_payments','sub_pay_amount_chk',        'amount > 0 AND months >= 1'),
    ('users',               'users_org_by_role_chk',      '(role = ''SUPER_ADMIN'') = (organization_id IS NULL)'),
    ('branches',            'branches_rates_chk',         'tax_bps BETWEEN 0 AND 10000 AND service_charge_bps BETWEEN 0 AND 10000'),
    ('menu_items',          'menu_items_price_chk',       'base_price >= 0'),
    ('branch_menu_items',   'branch_menu_price_chk',      'price_override IS NULL OR price_override >= 0'),
    ('modifier_groups',     'modifier_groups_select_chk', 'min_select >= 0 AND max_select >= 1 AND min_select <= max_select'),
    ('dining_tables',       'dining_tables_seats_chk',    'seats >= 1'),
    ('order_counters',      'order_counters_chk',         'last_number >= 0'),
    ('orders',              'orders_number_chk',          'order_number >= 1'),
    ('orders',              'orders_money_chk',           'subtotal >= 0 AND discount >= 0 AND discount <= subtotal AND service_charge >= 0 AND tax >= 0 AND total >= 0'),
    ('orders',              'orders_total_v2_chk',        'delivery_fee >= 0 AND total = subtotal - discount + service_charge + tax + delivery_fee'),
    ('orders',              'orders_delivery_chk',        'type <> ''DELIVERY'' OR (delivery_address IS NOT NULL AND customer_phone IS NOT NULL)'),
    ('orders',              'orders_rates_chk',           'tax_bps BETWEEN 0 AND 10000 AND service_charge_bps BETWEEN 0 AND 10000'),
    ('orders',              'orders_dine_in_table_chk',   'type <> ''DINE_IN'' OR table_id IS NOT NULL OR status IN (''PAID'',''CANCELLED'')'),
    ('orders',              'orders_paid_at_chk',         '(status = ''PAID'') = (paid_at IS NOT NULL)'),
    ('order_items',         'order_items_qty_chk',        'quantity >= 1 AND unit_price >= 0'),
    ('order_items',         'order_items_line_chk',       'line_total = unit_price * quantity'),
    ('payments',            'payments_amount_chk',        'amount > 0 AND (tendered IS NULL OR tendered >= amount)'),
    ('payments',            'payments_refund_link_chk',   'is_refund = (refund_of_id IS NOT NULL)'),
    ('expenses',            'expenses_amount_chk',        'amount > 0'),
    ('branch_stocks',       'branch_stocks_low_chk',      'low_stock_level >= 0'),
    ('stock_movements',     'stock_movements_qty_chk',    'quantity <> 0 AND (unit_cost IS NULL OR unit_cost >= 0) AND (total_cost IS NULL OR total_cost >= 0)'),
    ('stock_movements',     'stock_movements_sign_chk',   '(type = ''PURCHASE'' AND quantity > 0) OR (type IN (''SALE'', ''WASTE'') AND quantity < 0) OR type = ''ADJUSTMENT'''),
    ('recipe_lines',        'recipe_lines_qty_chk',       'quantity > 0')
  ) AS t(tbl, name, expr)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', c.tbl, c.name, c.expr);
    END IF;
  END LOOP;
END $$;

-- At most one open order per table (blocks double-seating races).
CREATE UNIQUE INDEX IF NOT EXISTS orders_one_active_per_table
  ON orders (table_id)
  WHERE table_id IS NOT NULL AND status IN ('OPEN', 'IN_KITCHEN', 'READY', 'SERVED');

-- Only one OWNER per organization.
CREATE UNIQUE INDEX IF NOT EXISTS users_one_owner_per_org
  ON users (organization_id) WHERE role = 'OWNER';

-- ───────────── Cross-tenant consistency ─────────────
-- A child row's organization_id must equal its parent's. Without this, a bug could attach an
-- order in organization A to a branch of organization B even though RLS hides B's rows.
-- Usage: same_org_guard(parent_table, fk_column)

CREATE OR REPLACE FUNCTION same_org_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parent_table text := TG_ARGV[0];
  fk_column    text := TG_ARGV[1];
  fk_value     uuid;
  parent_org   uuid;
BEGIN
  EXECUTE format('SELECT ($1).%I', fk_column) INTO fk_value USING NEW;
  IF fk_value IS NULL THEN
    RETURN NEW;
  END IF;
  EXECUTE format('SELECT organization_id FROM %I WHERE id = $1', parent_table)
    INTO parent_org USING fk_value;
  IF parent_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'cross-tenant reference: %.% -> %', TG_TABLE_NAME, fk_column, parent_table
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE
  g record;
BEGIN
  FOR g IN SELECT * FROM (VALUES
    ('branch_members',            'branches',        'branch_id'),
    ('branch_members',            'users',           'user_id'),
    ('menu_items',                'menu_categories', 'category_id'),
    ('branch_menu_items',         'branches',        'branch_id'),
    ('branch_menu_items',         'menu_items',      'menu_item_id'),
    ('modifier_options',          'modifier_groups', 'modifier_group_id'),
    ('menu_item_modifier_groups', 'menu_items',      'menu_item_id'),
    ('menu_item_modifier_groups', 'modifier_groups', 'modifier_group_id'),
    ('dining_areas',              'branches',        'branch_id'),
    ('dining_tables',             'branches',        'branch_id'),
    ('dining_tables',             'dining_areas',    'dining_area_id'),
    ('order_counters',            'branches',        'branch_id'),
    ('orders',                    'branches',        'branch_id'),
    ('orders',                    'dining_tables',   'table_id'),
    ('orders',                    'users',           'created_by_id'),
    ('order_items',               'orders',          'order_id'),
    ('order_item_modifiers',      'order_items',     'order_item_id'),
    ('payments',                  'orders',          'order_id'),
    ('payments',                  'branches',        'branch_id'),
    ('payments',                  'users',           'received_by_id'),
    ('expenses',                  'branches',        'branch_id'),
    ('expenses',                  'users',           'created_by_id'),
    ('branch_stocks',             'branches',        'branch_id'),
    ('branch_stocks',             'ingredients',     'ingredient_id'),
    ('stock_movements',           'branches',        'branch_id'),
    ('stock_movements',           'ingredients',     'ingredient_id'),
    ('stock_movements',           'orders',          'order_id'),
    ('stock_movements',           'users',           'created_by_id'),
    ('recipe_lines',              'menu_items',      'menu_item_id'),
    ('recipe_lines',              'ingredients',     'ingredient_id')
  ) AS t(child, parent, col)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'trg_same_org_' || g.col, g.child);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %I, organization_id ON %I
         FOR EACH ROW EXECUTE FUNCTION same_org_guard(%L, %L)',
      'trg_same_org_' || g.col, g.col, g.child, g.parent, g.col);
  END LOOP;
END $$;

-- Payment branch must match its order's branch.
CREATE OR REPLACE FUNCTION payment_branch_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orders WHERE id = NEW.order_id AND branch_id = NEW.branch_id) THEN
    RAISE EXCEPTION 'payment branch does not match order branch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_payment_branch ON payments;
CREATE TRIGGER trg_payment_branch BEFORE INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION payment_branch_guard();

-- ───────────── Append-only money ─────────────
-- Payments are never edited or deleted; corrections are refund rows.

CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS trg_payments_append_only ON payments;
CREATE TRIGGER trg_payments_append_only BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

DROP TRIGGER IF EXISTS trg_stock_movements_append_only ON stock_movements;
CREATE TRIGGER trg_stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- A paid order's money columns are frozen.
CREATE OR REPLACE FUNCTION freeze_paid_order() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'PAID' AND (
       NEW.subtotal <> OLD.subtotal OR NEW.discount <> OLD.discount OR NEW.tax <> OLD.tax
    OR NEW.delivery_fee <> OLD.delivery_fee
    OR NEW.service_charge <> OLD.service_charge OR NEW.total <> OLD.total OR NEW.status <> OLD.status
  ) THEN
    RAISE EXCEPTION 'paid order % is frozen', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_freeze_paid_order ON orders;
CREATE TRIGGER trg_freeze_paid_order BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION freeze_paid_order();
