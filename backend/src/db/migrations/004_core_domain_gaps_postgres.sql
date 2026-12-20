-- 004: Core Domain Gaps (Parts 15-17, 19-27) — PostgreSQL 16+
-- Strictly additive & non-destructive; preserves all existing rows.

ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS funding_source TEXT NOT NULL DEFAULT 'platform' CHECK (funding_source IN ('platform', 'restaurant', 'shared'));
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS first_order_only SMALLINT NOT NULL DEFAULT 0 CHECK (first_order_only IN (0, 1));
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS budget_limit NUMERIC(12, 2);
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS budget_used NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_funding_source TEXT;

ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS max_concurrent_orders INTEGER;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS group_id TEXT;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS branch_label TEXT;

ALTER TABLE public.cart_items ADD COLUMN IF NOT EXISTS unit_price_snapshot NUMERIC(12, 2);

ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'pin_confirmed', 'geocoded'));

CREATE TABLE IF NOT EXISTS public.payment_attempts (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  provider TEXT NOT NULL,
  method TEXT NOT NULL,
  provider_order_id TEXT,
  provider_payment_id TEXT,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL CHECK (status IN ('initiated', 'pending', 'succeeded', 'failed', 'cancelled')),
  failure_code TEXT,
  failure_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_payment ON public.payment_attempts(payment_id, attempt_number DESC);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_order ON public.payment_attempts(order_id);

CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid SMALLINT NOT NULL DEFAULT 0 CHECK (signature_valid IN (0, 1)),
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload_sha256 TEXT NOT NULL,
  failure_reason TEXT,
  order_id TEXT,
  payment_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  processed_at TIMESTAMPTZ,
  UNIQUE(provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_created ON public.payment_webhook_events(created_at DESC);

CREATE TABLE IF NOT EXISTS public.financial_ledger_accounts (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'revenue', 'expense', 'equity')),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('debit', 'credit')),
  currency TEXT NOT NULL DEFAULT 'INR',
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.financial_journals (
  id TEXT PRIMARY KEY,
  journal_number TEXT NOT NULL UNIQUE,
  source_module TEXT NOT NULL,
  source_reference_id TEXT,
  journal_type TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'INR',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_fin_journals_source ON public.financial_journals(source_module, source_reference_id);

CREATE TABLE IF NOT EXISTS public.financial_journal_entries (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL REFERENCES public.financial_journals(id) ON DELETE RESTRICT,
  account_code TEXT NOT NULL REFERENCES public.financial_ledger_accounts(code) ON DELETE RESTRICT,
  debit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
  credit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  counterparty_type TEXT,
  counterparty_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_fin_entries_account ON public.financial_journal_entries(account_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fin_entries_journal ON public.financial_journal_entries(journal_id);

CREATE TABLE IF NOT EXISTS public.cod_collections (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  payment_id TEXT REFERENCES public.payments(id) ON DELETE SET NULL,
  delivery_partner_id TEXT REFERENCES public.delivery_partners(id) ON DELETE SET NULL,
  expected_amount NUMERIC(12, 2) NOT NULL CHECK (expected_amount >= 0),
  collected_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (collected_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'collected', 'deposited', 'disputed')),
  collected_at TIMESTAMPTZ,
  deposited_at TIMESTAMPTZ,
  reconciled_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_cod_collections_status ON public.cod_collections(status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.delivery_failure_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  delivery_assignment_id TEXT REFERENCES public.delivery_assignments(id) ON DELETE SET NULL,
  delivery_partner_id TEXT NOT NULL REFERENCES public.delivery_partners(id) ON DELETE RESTRICT,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('customer_unreachable', 'wrong_address', 'customer_refused', 'vehicle_issue', 'restaurant_delay', 'safety_issue', 'other')),
  notes TEXT NOT NULL DEFAULT '',
  return_status TEXT NOT NULL DEFAULT 'none' CHECK (return_status IN ('none', 'return_initiated', 'returned_to_restaurant')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_delivery_failures_order ON public.delivery_failure_events(order_id);

CREATE TABLE IF NOT EXISTS public.restaurant_special_hours (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  special_date TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  open_time TEXT NOT NULL DEFAULT '09:00',
  close_time TEXT NOT NULL DEFAULT '23:00',
  is_closed SMALLINT NOT NULL DEFAULT 0 CHECK (is_closed IN (0, 1)),
  UNIQUE(restaurant_id, special_date)
);

CREATE TABLE IF NOT EXISTS public.restaurant_staff_members (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  staff_role TEXT NOT NULL CHECK (staff_role IN ('manager', 'kitchen', 'cashier')),
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(restaurant_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_rest_staff_user ON public.restaurant_staff_members(user_id, is_active);

CREATE TABLE IF NOT EXISTS public.restaurant_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_rest_groups_owner ON public.restaurant_groups(owner_user_id);

CREATE TABLE IF NOT EXISTS public.menu_schedules (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES public.food_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  day_of_week SMALLINT CHECK (day_of_week IS NULL OR day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_menu_schedules_rest ON public.menu_schedules(restaurant_id, category_id);

CREATE TABLE IF NOT EXISTS public.delivery_exclusion_zones (
  id TEXT PRIMARY KEY,
  city TEXT NOT NULL,
  postal_code TEXT,
  reason TEXT NOT NULL DEFAULT '',
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_excl_zones_city ON public.delivery_exclusion_zones(city, is_active);

CREATE TABLE IF NOT EXISTS public.serviceability_decisions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  restaurant_id TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  distance_km DOUBLE PRECISION,
  serviceable SMALLINT NOT NULL CHECK (serviceable IN (0, 1)),
  reason_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_serviceability_created ON public.serviceability_decisions(created_at DESC);

CREATE TABLE IF NOT EXISTS public.delivery_distance_slabs (
  id TEXT PRIMARY KEY,
  min_km DOUBLE PRECISION NOT NULL CHECK (min_km >= 0),
  max_km DOUBLE PRECISION NOT NULL CHECK (max_km > min_km),
  fee NUMERIC(12, 2) NOT NULL CHECK (fee >= 0),
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.delivery_pricing_surcharges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  surcharge_type TEXT NOT NULL CHECK (surcharge_type IN ('peak_hour', 'weather', 'festival')),
  day_of_week SMALLINT CHECK (day_of_week IS NULL OR day_of_week BETWEEN 0 AND 6),
  start_time TEXT,
  end_time TEXT,
  flat_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (flat_amount >= 0),
  multiplier DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (multiplier >= 1),
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.device_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  push_token TEXT NOT NULL,
  app_version TEXT,
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(user_id, push_token)
);

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_category TEXT NOT NULL CHECK (event_category IN ('orders', 'payments', 'delivery', 'promotions', 'account')),
  in_app_enabled SMALLINT NOT NULL DEFAULT 1 CHECK (in_app_enabled IN (0, 1)),
  push_enabled SMALLINT NOT NULL DEFAULT 1 CHECK (push_enabled IN (0, 1)),
  sms_enabled SMALLINT NOT NULL DEFAULT 1 CHECK (sms_enabled IN (0, 1)),
  email_enabled SMALLINT NOT NULL DEFAULT 1 CHECK (email_enabled IN (0, 1)),
  language_code TEXT NOT NULL DEFAULT 'en' CHECK (language_code IN ('en', 'hi', 'ur')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (user_id, event_category)
);

CREATE TABLE IF NOT EXISTS public.notification_templates (
  id TEXT PRIMARY KEY,
  template_code TEXT NOT NULL,
  event_type TEXT NOT NULL,
  language_code TEXT NOT NULL DEFAULT 'en' CHECK (language_code IN ('en', 'hi', 'ur')),
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'push', 'sms', 'email')),
  title_template TEXT NOT NULL DEFAULT '',
  body_template TEXT NOT NULL,
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(template_code, language_code, channel)
);

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('sent', 'logged', 'skipped_unconfigured', 'skipped_preference', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_notif_attempts_notif ON public.notification_delivery_attempts(notification_id);

-- Lock down all new tables from direct Supabase PostgREST anon/authenticated access
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'payment_attempts', 'payment_webhook_events',
    'financial_ledger_accounts', 'financial_journals', 'financial_journal_entries', 'cod_collections',
    'delivery_failure_events', 'restaurant_special_hours', 'restaurant_staff_members',
    'restaurant_groups', 'menu_schedules', 'delivery_exclusion_zones', 'serviceability_decisions',
    'delivery_distance_slabs', 'delivery_pricing_surcharges',
    'device_tokens', 'notification_preferences', 'notification_templates', 'notification_delivery_attempts'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
