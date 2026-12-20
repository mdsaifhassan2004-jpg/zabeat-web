-- 003: Complete platform gaps (Parts 46-63 + Aleefaraba vs Zabeat matrix) — PostgreSQL
-- Non-destructive additive migration; preserves all existing rows.

-- Part 58: Per-account brute-force lockout columns on users
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

-- Part 54/56: Request correlation & tamper-evident hash chain columns on admin_audit_logs
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS entry_hash TEXT;

-- Part 52: Feature Flags
CREATE TABLE IF NOT EXISTS public.feature_flags (
  key TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT '',
  is_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_enabled IN (0, 1)),
  scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'city')),
  allowed_cities_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- Part 53: Maker-Checker Approval Workflows
CREATE TABLE IF NOT EXISTS public.approval_requests (
  id TEXT PRIMARY KEY,
  request_type TEXT NOT NULL CHECK (request_type IN ('refund', 'settlement', 'setting_change', 'role_change', 'data_deletion')),
  target_type TEXT NOT NULL,
  target_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON public.approval_requests(status, created_at DESC);

-- Part 50/60/61/63 & Matrix: Delivery Zones / Service Areas (Bhagalpur -> Bihar -> Multi-state)
CREATE TABLE IF NOT EXISTS public.service_areas (
  id TEXT PRIMARY KEY,
  country TEXT NOT NULL DEFAULT 'IN',
  state TEXT NOT NULL,
  district TEXT,
  city TEXT NOT NULL,
  postal_code TEXT,
  launch_stage TEXT NOT NULL DEFAULT 'pilot' CHECK (launch_stage IN ('planned', 'pilot', 'active', 'paused')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  delivery_fee_override NUMERIC(10, 2),
  min_order_override NUMERIC(10, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_areas_city_pin ON public.service_areas(country, state, city, COALESCE(postal_code, ''));
CREATE INDEX IF NOT EXISTS idx_service_areas_active ON public.service_areas(is_active, city);

-- Matrix: Structured Restaurant Operating Hours & Scheduled Temporary Closures
CREATE TABLE IF NOT EXISTS public.restaurant_operating_hours (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  open_time TEXT NOT NULL,
  close_time TEXT NOT NULL,
  is_closed INTEGER NOT NULL DEFAULT 0 CHECK (is_closed IN (0, 1)),
  UNIQUE(restaurant_id, day_of_week)
);

CREATE TABLE IF NOT EXISTS public.restaurant_closures (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_restaurant_closures_rest ON public.restaurant_closures(restaurant_id, ends_at);

-- Matrix: Customer Wishlist / Favourite Restaurants & Food Items
CREATE TABLE IF NOT EXISTS public.favorites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('restaurant', 'food_item')),
  target_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(user_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON public.favorites(user_id, target_type);

-- Parts 46/49: Lightweight Acquisition Attribution & Search Conversion Events
CREATE TABLE IF NOT EXISTS public.acquisition_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'direct',
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referral_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_acquisition_events_created ON public.acquisition_events(created_at DESC);

CREATE TABLE IF NOT EXISTS public.search_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  query_text TEXT NOT NULL,
  city TEXT,
  results_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_search_events_created ON public.search_events(created_at DESC);

-- Part 62: Transactional Outbox Events (for async workers / n8n webhooks)
CREATE TABLE IF NOT EXISTS public.outbox_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_events_status ON public.outbox_events(status, created_at);

-- Part 43/63: Privacy Consents & Deletion Requests
CREATE TABLE IF NOT EXISTS public.user_consents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  consent_type TEXT NOT NULL CHECK (consent_type IN ('terms', 'privacy', 'marketing_sms', 'marketing_push', 'marketing_email', 'location')),
  granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
  policy_version TEXT NOT NULL DEFAULT '1.0',
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_user_consents_user ON public.user_consents(user_id, consent_type);

CREATE TABLE IF NOT EXISTS public.data_deletion_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'completed', 'rejected')),
  reviewed_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_status ON public.data_deletion_requests(status, created_at DESC);

-- Part 54: Append-only trigger on admin_audit_logs
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON public.admin_audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- Lock down all new tables from Supabase Data API (RLS + REVOKE)
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'feature_flags',
    'approval_requests',
    'service_areas',
    'restaurant_operating_hours',
    'restaurant_closures',
    'favorites',
    'acquisition_events',
    'search_events',
    'outbox_events',
    'user_consents',
    'data_deletion_requests'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END;
$$;
