-- 008: Device Security, Retention Policies, Fraud/Trust & Lifecycle Automation (Parts 42-45) — PostgreSQL 16+
-- Strictly additive & non-destructive; preserves all existing rows.

CREATE TABLE IF NOT EXISTS public.customer_devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web', 'windows', 'other')),
  is_trusted SMALLINT NOT NULL DEFAULT 0 CHECK (is_trusted IN (0, 1)),
  last_ip TEXT,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(user_id, device_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_cust_devices_user ON public.customer_devices(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS public.security_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_security_events_user ON public.security_events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.data_retention_policies (
  domain_key TEXT PRIMARY KEY,
  retention_days INTEGER NOT NULL CHECK (retention_days BETWEEN 7 AND 3650),
  action_mode TEXT NOT NULL DEFAULT 'archive_or_purge' CHECK (action_mode IN ('archive_or_purge', 'anonymize', 'retain_legal')),
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.risk_profiles (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  risk_level TEXT NOT NULL DEFAULT 'low' CHECK (risk_level IN ('low', 'medium', 'high', 'blocked')),
  flags_json TEXT NOT NULL DEFAULT '[]',
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.fraud_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  rule_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  details_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'confirmed_fraud', 'dismissed')),
  resolution_notes TEXT,
  resolved_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_fraud_alerts_status ON public.fraud_alerts(status, severity, created_at DESC);

CREATE TABLE IF NOT EXISTS public.lifecycle_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  segment_key TEXT NOT NULL CHECK (segment_key IN ('no_order_yet', 'new_users', 'repeat_customers', 'at_risk_30d', 'churned_60d')),
  title TEXT NOT NULL,
  message_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'completed')),
  last_sent_count INTEGER NOT NULL DEFAULT 0,
  last_run_at TIMESTAMPTZ,
  created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'customer_devices', 'security_events', 'data_retention_policies',
    'risk_profiles', 'fraud_alerts', 'lifecycle_campaigns'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
