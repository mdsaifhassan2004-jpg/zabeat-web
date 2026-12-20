-- 006: Support Disputes, Reviews+, Loyalty, Referrals, Preferences & Wishlists (Parts 28-33) — PostgreSQL 16+
-- Strictly additive & non-destructive; preserves all existing rows.

ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS ticket_number TEXT;
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'general';
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS assigned_to_user_id TEXT;
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS escalated SMALLINT NOT NULL DEFAULT 0 CHECK (escalated IN (0, 1));
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS csat_rating INTEGER CHECK (csat_rating IS NULL OR csat_rating BETWEEN 1 AND 5);
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS sla_due_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  is_internal SMALLINT NOT NULL DEFAULT 0 CHECK (is_internal IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs_ticket ON public.support_ticket_messages(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.support_disputes (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  raised_by_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  counterparty_type TEXT NOT NULL CHECK (counterparty_type IN ('restaurant', 'delivery_partner', 'platform')),
  dispute_type TEXT NOT NULL CHECK (dispute_type IN ('missing_item', 'wrong_item', 'food_quality', 'damaged', 'late_delivery', 'payment', 'other')),
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved_refund', 'resolved_credit', 'dismissed')),
  resolution_notes TEXT,
  resolved_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON public.support_disputes(status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.review_replies (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL UNIQUE REFERENCES public.reviews(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.review_votes (
  review_id TEXT NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  is_helpful SMALLINT NOT NULL CHECK (is_helpful IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (review_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.review_reports (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
  reported_by_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.loyalty_tiers (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  min_lifetime_points INTEGER NOT NULL DEFAULT 0,
  earn_multiplier DOUBLE PRECISION NOT NULL DEFAULT 1,
  benefits_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS public.loyalty_accounts (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  available_points INTEGER NOT NULL DEFAULT 0 CHECK (available_points >= 0),
  pending_points INTEGER NOT NULL DEFAULT 0 CHECK (pending_points >= 0),
  lifetime_points INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_points >= 0),
  tier_code TEXT NOT NULL DEFAULT 'bronze',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.loyalty_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('earn', 'redeem', 'expire', 'adjust_credit', 'adjust_debit', 'referral_bonus')),
  points_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_user ON public.loyalty_ledger(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.referral_codes (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.referrals (
  id TEXT PRIMARY KEY,
  referrer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  referee_user_id TEXT NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  code_used TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'qualified', 'rewarded', 'reversed', 'flagged_fraud')),
  reward_points_referrer INTEGER NOT NULL DEFAULT 0,
  reward_points_referee INTEGER NOT NULL DEFAULT 0,
  qualifying_order_id TEXT,
  qualified_at TIMESTAMPTZ,
  rewarded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CHECK (referrer_user_id != referee_user_id)
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON public.referrals(referrer_user_id, status);

CREATE TABLE IF NOT EXISTS public.customer_preferences (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  preferred_language TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi', 'ur')),
  dietary_prefs_json TEXT NOT NULL DEFAULT '[]',
  allergies_json TEXT NOT NULL DEFAULT '[]',
  cuisine_prefs_json TEXT NOT NULL DEFAULT '[]',
  personalization_enabled SMALLINT NOT NULL DEFAULT 1 CHECK (personalization_enabled IN (0, 1)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.profile_change_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_profile_history_user ON public.profile_change_history(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.favorite_collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(user_id, name)
);

CREATE TABLE IF NOT EXISTS public.favorite_collection_items (
  collection_id TEXT NOT NULL REFERENCES public.favorite_collections(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('restaurant', 'food_item')),
  target_id TEXT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (collection_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS public.recently_viewed_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('restaurant', 'food_item')),
  target_id TEXT NOT NULL,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE(user_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_recently_viewed_user ON public.recently_viewed_items(user_id, viewed_at DESC);

-- Lock down all new tables from direct Supabase PostgREST anon/authenticated access
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'support_ticket_messages', 'support_disputes',
    'review_replies', 'review_votes', 'review_reports',
    'loyalty_tiers', 'loyalty_accounts', 'loyalty_ledger',
    'referral_codes', 'referrals',
    'customer_preferences', 'profile_change_history',
    'favorite_collections', 'favorite_collection_items', 'recently_viewed_items'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
