-- 007: API Docs, Food Allergens/Fees, Tax Rules & Checkout Sessions (Parts 1-14) — PostgreSQL 16+
-- Strictly additive & non-destructive; preserves all existing rows.

ALTER TABLE public.food_items ADD COLUMN IF NOT EXISTS allergens_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE public.food_items ADD COLUMN IF NOT EXISTS packaging_fee NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS packaging_fee NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS platform_fee NUMERIC(12, 2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.tax_rules (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  applies_to TEXT NOT NULL CHECK (applies_to IN ('food', 'delivery', 'packaging', 'platform')),
  rate_percent DOUBLE PRECISION NOT NULL CHECK (rate_percent BETWEEN 0 AND 40),
  hsn_sac_code TEXT,
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  effective_from TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.checkout_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  cart_id TEXT,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  address_id TEXT NOT NULL REFERENCES public.addresses(id) ON DELETE RESTRICT,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cod', 'upi', 'online', 'card')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'expired', 'cancelled')),
  pricing_snapshot_json TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  order_id TEXT REFERENCES public.orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_user ON public.checkout_sessions(user_id, created_at DESC);

-- Lock down new tables from direct Supabase PostgREST anon/authenticated access
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['tax_rules', 'checkout_sessions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
