-- 005: Discovery, Ads, Subscriptions, Messaging & Saved Payment Methods (Parts 34-41) — PostgreSQL 16+
-- Strictly additive & non-destructive; preserves all existing rows.

CREATE TABLE IF NOT EXISTS public.search_synonyms (
  id TEXT PRIMARY KEY,
  term TEXT NOT NULL UNIQUE,
  synonyms_json TEXT NOT NULL DEFAULT '[]',
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.customer_search_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  query_text TEXT NOT NULL,
  city TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_cust_search_hist_user ON public.customer_search_history(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ad_campaigns (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  placement TEXT NOT NULL CHECK (placement IN ('home_featured', 'search_top', 'banner')),
  bid_type TEXT NOT NULL CHECK (bid_type IN ('cpm', 'cpc', 'flat')),
  bid_amount NUMERIC(12, 2) NOT NULL CHECK (bid_amount >= 0),
  daily_budget NUMERIC(12, 2) NOT NULL CHECK (daily_budget >= 0),
  total_budget NUMERIC(12, 2) NOT NULL CHECK (total_budget >= 0),
  spent_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (spent_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('draft', 'pending_approval', 'active', 'paused', 'rejected', 'exhausted')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  review_notes TEXT,
  reviewed_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_status ON public.ad_campaigns(status, placement);

CREATE TABLE IF NOT EXISTS public.ad_events (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES public.ad_campaigns(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  user_id TEXT,
  dedup_key TEXT NOT NULL,
  ip_address TEXT,
  cost_amount NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (cost_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(campaign_id, event_type, dedup_key)
);
CREATE INDEX IF NOT EXISTS idx_ad_events_campaign ON public.ad_events(campaign_id, event_type);

CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  monthly_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  yearly_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (yearly_price >= 0),
  commission_discount_percent DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (commission_discount_percent BETWEEN 0 AND 50),
  max_menu_items INTEGER,
  max_branches INTEGER,
  features_json TEXT NOT NULL DEFAULT '[]',
  trial_days INTEGER NOT NULL DEFAULT 0 CHECK (trial_days BETWEEN 0 AND 90),
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.restaurant_subscriptions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
  status TEXT NOT NULL CHECK (status IN ('trial', 'pending_payment', 'active', 'grace_period', 'cancelled', 'expired')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_rest_subs_rest ON public.restaurant_subscriptions(restaurant_id, status);

CREATE TABLE IF NOT EXISTS public.subscription_invoices (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES public.restaurant_subscriptions(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'void')),
  provider_ref TEXT,
  due_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.order_conversations (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'flagged')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.order_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.order_conversations(id) ON DELETE CASCADE,
  sender_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_url TEXT,
  is_reported SMALLINT NOT NULL DEFAULT 0 CHECK (is_reported IN (0, 1)),
  report_reason TEXT,
  is_hidden SMALLINT NOT NULL DEFAULT 0 CHECK (is_hidden IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_order_messages_conv ON public.order_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.saved_payment_methods (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  method_type TEXT NOT NULL CHECK (method_type IN ('card', 'upi', 'netbanking')),
  provider TEXT NOT NULL,
  provider_token_ref TEXT NOT NULL,
  masked_label TEXT NOT NULL,
  brand_or_handle TEXT,
  expiry_month INTEGER CHECK (expiry_month IS NULL OR expiry_month BETWEEN 1 AND 12),
  expiry_year INTEGER CHECK (expiry_year IS NULL OR expiry_year BETWEEN 2024 AND 2100),
  is_default SMALLINT NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(user_id, provider, provider_token_ref)
);
CREATE INDEX IF NOT EXISTS idx_saved_pm_user ON public.saved_payment_methods(user_id, status);

-- Lock down all new tables from direct Supabase PostgREST anon/authenticated access
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'search_synonyms', 'customer_search_history',
    'ad_campaigns', 'ad_events',
    'subscription_plans', 'restaurant_subscriptions', 'subscription_invoices',
    'order_conversations', 'order_messages',
    'saved_payment_methods'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
