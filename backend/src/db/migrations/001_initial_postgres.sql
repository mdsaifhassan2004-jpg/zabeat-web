-- Zabeat Production PostgreSQL / Supabase Migration (001_initial_postgres.sql)
-- Exact column-level parity with 001_initial_sqlite.sql, hardened for Supabase:
--   - TEXT primary/foreign keys compatible with UUIDs and semantic RBAC IDs
--   - TIMESTAMPTZ timestamps (parsed to ISO-8601 UTC strings by backend pg adapter)
--   - NUMERIC(12, 2) for money/pricing (parsed to JS Number by backend pg adapter)
--   - INTEGER 0/1 flags with CHECK constraints for cross-dialect query parity
--   - Fixed search_path trigger function + attached updated_at triggers
--   - Complete indexes covering all foreign keys and hot query paths
--   - RLS enabled on every table in public schema + anon/authenticated revoked
--     (Zabeat uses its own Node.js API and JWT auth, not direct Data API access)

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- =========================================================
-- 1. Identity, RBAC & Sessions
-- =========================================================
CREATE TABLE IF NOT EXISTS public.roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.permissions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  module TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_id TEXT NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX IF NOT EXISTS idx_role_permissions_permission_id ON public.role_permissions(permission_id);

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  email_verified_at TIMESTAMPTZ,
  phone_verified_at TIMESTAMPTZ,
  avatar_url TEXT,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_users_role_id ON public.users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_is_active ON public.users(is_active);

CREATE TABLE IF NOT EXISTS public.refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON public.refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS public.otp_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES public.users(id) ON DELETE CASCADE,
  destination TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('phone_verify', 'email_verify', 'login', 'password_reset')),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_otp_destination_purpose ON public.otp_codes(destination, purpose);
CREATE INDEX IF NOT EXISTS idx_otp_codes_user_id ON public.otp_codes(user_id);

CREATE TABLE IF NOT EXISTS public.customer_profiles (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  preferred_cuisine TEXT,
  default_address_id TEXT,
  dietary_notes TEXT,
  marketing_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (marketing_opt_in IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS public.addresses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT,
  line1 TEXT NOT NULL,
  line2 TEXT,
  landmark TEXT,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  postal_code TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'IN',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_addresses_user_id ON public.addresses(user_id);

-- =========================================================
-- 2. Uploaded Files (Public Media & Private KYC Docs)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.uploaded_files (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  purpose TEXT NOT NULL CHECK (purpose IN ('avatar', 'restaurant_image', 'food_image', 'banner', 'restaurant_doc', 'halal_doc', 'delivery_doc')),
  original_name TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_uploaded_files_owner ON public.uploaded_files(owner_user_id);

-- =========================================================
-- 3. Restaurants, Documents & Halal Verification
-- =========================================================
CREATE TABLE IF NOT EXISTS public.restaurants (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  cuisine_types_json TEXT NOT NULL DEFAULT '[]',
  phone TEXT NOT NULL,
  email TEXT,
  address_line1 TEXT NOT NULL,
  address_line2 TEXT,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  postal_code TEXT NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  logo_url TEXT,
  cover_image_url TEXT,
  gallery_urls_json TEXT NOT NULL DEFAULT '[]',
  opening_hours_json TEXT NOT NULL DEFAULT '{}',
  price_tier INTEGER NOT NULL DEFAULT 2 CHECK (price_tier BETWEEN 1 AND 4),
  avg_prep_time_min INTEGER NOT NULL DEFAULT 25 CHECK (avg_prep_time_min BETWEEN 5 AND 180),
  base_delivery_fee NUMERIC(12, 2) NOT NULL DEFAULT 25 CHECK (base_delivery_fee >= 0),
  min_order_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  commission_rate_override NUMERIC(5, 2) CHECK (commission_rate_override IS NULL OR (commission_rate_override >= 0 AND commission_rate_override <= 100)),
  is_accepting_orders INTEGER NOT NULL DEFAULT 0 CHECK (is_accepting_orders IN (0, 1)),
  is_delivery_available INTEGER NOT NULL DEFAULT 1 CHECK (is_delivery_available IN (0, 1)),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
  rejection_reason TEXT,
  approved_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  halal_status TEXT NOT NULL DEFAULT 'unverified' CHECK (halal_status IN ('unverified', 'pending_review', 'verified', 'rejected', 'expired')),
  halal_authority TEXT,
  halal_certificate_number TEXT,
  halal_verified_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  halal_verified_at TIMESTAMPTZ,
  halal_expires_at TIMESTAMPTZ,
  rating_avg DOUBLE PRECISION NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_restaurants_owner ON public.restaurants(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_restaurants_approval_halal ON public.restaurants(approval_status, halal_status, is_active);
CREATE INDEX IF NOT EXISTS idx_restaurants_city ON public.restaurants(city);
CREATE INDEX IF NOT EXISTS idx_restaurants_rating ON public.restaurants(rating_avg DESC);
CREATE INDEX IF NOT EXISTS idx_restaurants_approved_by ON public.restaurants(approved_by);
CREATE INDEX IF NOT EXISTS idx_restaurants_halal_verified_by ON public.restaurants(halal_verified_by);

CREATE TABLE IF NOT EXISTS public.restaurant_documents (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES public.uploaded_files(id) ON DELETE RESTRICT,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('fssai_license', 'business_registration', 'tax_id', 'halal_certificate', 'meat_supplier_invoice', 'hygiene_certificate', 'owner_id', 'other')),
  document_number TEXT,
  expires_at TIMESTAMPTZ,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  review_notes TEXT,
  reviewed_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_restaurant_documents_restaurant ON public.restaurant_documents(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_restaurant_documents_file_id ON public.restaurant_documents(file_id);
CREATE INDEX IF NOT EXISTS idx_restaurant_documents_reviewed_by ON public.restaurant_documents(reviewed_by);

CREATE TABLE IF NOT EXISTS public.restaurant_verifications (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  verification_type TEXT NOT NULL CHECK (verification_type IN ('onboarding', 'halal', 'renewal')),
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'verified', 'rejected', 'expired')),
  certifying_body TEXT,
  certificate_number TEXT,
  certificate_expires_at TIMESTAMPTZ,
  declaration_notes TEXT,
  submitted_by TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  review_notes TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_restaurant_verifications_restaurant ON public.restaurant_verifications(restaurant_id, verification_type, status);
CREATE INDEX IF NOT EXISTS idx_restaurant_verifications_submitted_by ON public.restaurant_verifications(submitted_by);
CREATE INDEX IF NOT EXISTS idx_restaurant_verifications_reviewed_by ON public.restaurant_verifications(reviewed_by);

CREATE TABLE IF NOT EXISTS public.restaurant_promotions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),
  min_order_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_restaurant_promotions_restaurant ON public.restaurant_promotions(restaurant_id);

-- =========================================================
-- 4. Catalog, Food Items & Customizations
-- =========================================================
CREATE TABLE IF NOT EXISTS public.food_categories (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT REFERENCES public.restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_food_categories_restaurant ON public.food_categories(restaurant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_food_categories_unique_scope ON public.food_categories(COALESCE(restaurant_id, '__global__'), slug);

CREATE TABLE IF NOT EXISTS public.food_items (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES public.food_categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  compare_at_price NUMERIC(12, 2) CHECK (compare_at_price IS NULL OR compare_at_price >= 0),
  image_url TEXT,
  is_veg INTEGER NOT NULL DEFAULT 0 CHECK (is_veg IN (0, 1)),
  halal_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (halal_status IN ('unverified', 'pending_review', 'verified', 'not_applicable', 'rejected')),
  halal_notes TEXT,
  spice_level TEXT CHECK (spice_level IN ('none', 'mild', 'medium', 'hot', 'extra_hot')),
  prep_time_min INTEGER CHECK (prep_time_min IS NULL OR prep_time_min BETWEEN 1 AND 180),
  calories INTEGER CHECK (calories IS NULL OR calories >= 0),
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
  is_popular INTEGER NOT NULL DEFAULT 0 CHECK (is_popular IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_food_items_restaurant ON public.food_items(restaurant_id, is_available);
CREATE INDEX IF NOT EXISTS idx_food_items_category ON public.food_items(category_id);

CREATE TABLE IF NOT EXISTS public.food_customizations (
  id TEXT PRIMARY KEY,
  food_item_id TEXT NOT NULL REFERENCES public.food_items(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  option_name TEXT NOT NULL,
  price_delta NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price_delta >= 0),
  is_required INTEGER NOT NULL DEFAULT 0 CHECK (is_required IN (0, 1)),
  is_multi_select INTEGER NOT NULL DEFAULT 0 CHECK (is_multi_select IN (0, 1)),
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_food_customizations_item ON public.food_customizations(food_item_id);

-- =========================================================
-- 5. Carts
-- =========================================================
CREATE TABLE IF NOT EXISTS public.carts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES public.restaurants(id) ON DELETE SET NULL,
  coupon_code TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_carts_restaurant_id ON public.carts(restaurant_id);

CREATE TABLE IF NOT EXISTS public.cart_items (
  id TEXT PRIMARY KEY,
  cart_id TEXT NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  food_item_id TEXT NOT NULL REFERENCES public.food_items(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  selected_customizations_json TEXT NOT NULL DEFAULT '[]',
  special_instructions TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON public.cart_items(cart_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_food_item ON public.cart_items(food_item_id);

-- =========================================================
-- 6. Coupons & Banners
-- =========================================================
CREATE TABLE IF NOT EXISTS public.coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),
  min_order_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  max_discount_amount NUMERIC(12, 2) CHECK (max_discount_amount IS NULL OR max_discount_amount >= 0),
  usage_limit_total INTEGER CHECK (usage_limit_total IS NULL OR usage_limit_total > 0),
  usage_limit_per_user INTEGER NOT NULL DEFAULT 1 CHECK (usage_limit_per_user > 0),
  used_count INTEGER NOT NULL DEFAULT 0,
  restaurant_id TEXT REFERENCES public.restaurants(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_coupons_restaurant_id ON public.coupons(restaurant_id);

CREATE TABLE IF NOT EXISTS public.promotional_banners (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  cta_type TEXT CHECK (cta_type IN ('restaurant', 'category', 'coupon', 'url', 'none')),
  cta_value TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- =========================================================
-- 7. Delivery Partners
-- =========================================================
CREATE TABLE IF NOT EXISTS public.delivery_partners (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('bicycle', 'scooter', 'motorcycle', 'car')),
  vehicle_number TEXT NOT NULL,
  license_number TEXT NOT NULL,
  documents_json TEXT NOT NULL DEFAULT '[]',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
  rejection_reason TEXT,
  approved_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  is_online INTEGER NOT NULL DEFAULT 0 CHECK (is_online IN (0, 1)),
  current_latitude DOUBLE PRECISION,
  current_longitude DOUBLE PRECISION,
  last_location_at TIMESTAMPTZ,
  rating_avg DOUBLE PRECISION NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  total_deliveries INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_delivery_partners_status ON public.delivery_partners(approval_status, is_online);
CREATE INDEX IF NOT EXISTS idx_delivery_partners_approved_by ON public.delivery_partners(approved_by);

-- =========================================================
-- 8. Orders, Order Items, History, Payments & Refunds
-- =========================================================
CREATE TABLE IF NOT EXISTS public.orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  customer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  delivery_partner_id TEXT REFERENCES public.delivery_partners(id) ON DELETE SET NULL,
  address_snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending',
    'confirmed',
    'preparing',
    'ready_for_pickup',
    'assigned_to_delivery_partner',
    'picked_up',
    'out_for_delivery',
    'delivered',
    'cancelled',
    'refunded'
  )),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cod', 'upi', 'online', 'card')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'cod_pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded')),
  currency TEXT NOT NULL DEFAULT 'INR',
  subtotal_amount NUMERIC(12, 2) NOT NULL CHECK (subtotal_amount >= 0),
  tax_amount NUMERIC(12, 2) NOT NULL CHECK (tax_amount >= 0),
  delivery_fee NUMERIC(12, 2) NOT NULL CHECK (delivery_fee >= 0),
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  commission_rate NUMERIC(5, 2) NOT NULL CHECK (commission_rate >= 0 AND commission_rate <= 100),
  commission_amount NUMERIC(12, 2) NOT NULL CHECK (commission_amount >= 0),
  coupon_id TEXT REFERENCES public.coupons(id) ON DELETE SET NULL,
  coupon_code TEXT,
  special_instructions TEXT NOT NULL DEFAULT '',
  estimated_delivery_min INTEGER,
  estimated_arrival_at TIMESTAMPTZ,
  distance_km DOUBLE PRECISION,
  cancel_reason TEXT,
  cancelled_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  idempotency_key TEXT UNIQUE,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON public.orders(customer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant ON public.orders(restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_delivery_partner ON public.orders(delivery_partner_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_coupon_id ON public.orders(coupon_id);
CREATE INDEX IF NOT EXISTS idx_orders_cancelled_by ON public.orders(cancelled_by);

CREATE TABLE IF NOT EXISTS public.order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  food_item_id TEXT REFERENCES public.food_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  selected_customizations_json TEXT NOT NULL DEFAULT '[]',
  customization_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (customization_total >= 0),
  line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0),
  special_instructions TEXT NOT NULL DEFAULT '',
  is_veg INTEGER NOT NULL DEFAULT 0 CHECK (is_veg IN (0, 1)),
  halal_status_snapshot TEXT NOT NULL DEFAULT 'unverified'
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_food_item ON public.order_items(food_item_id);

CREATE TABLE IF NOT EXISTS public.order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  changed_by_role TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON public.order_status_history(order_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_order_history_user ON public.order_status_history(changed_by_user_id);

CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  discount_amount NUMERIC(12, 2) NOT NULL CHECK (discount_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON public.coupon_redemptions(coupon_id, user_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user_id ON public.coupon_redemptions(user_id);

CREATE TABLE IF NOT EXISTS public.payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cod', 'upi', 'online', 'card')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'cod_pending', 'pending', 'succeeded', 'failed', 'refunded', 'partially_refunded')),
  provider_order_id TEXT,
  provider_payment_id TEXT UNIQUE,
  idempotency_key TEXT UNIQUE,
  failure_reason TEXT,
  verified_server_side INTEGER NOT NULL DEFAULT 0 CHECK (verified_server_side IN (0, 1)),
  raw_meta_json TEXT NOT NULL DEFAULT '{}',
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON public.payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_payments_provider_order ON public.payments(provider_order_id);

CREATE TABLE IF NOT EXISTS public.refunds (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
  provider_refund_id TEXT UNIQUE,
  initiated_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON public.refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_payment_id ON public.refunds(payment_id);
CREATE INDEX IF NOT EXISTS idx_refunds_initiated_by ON public.refunds(initiated_by);

-- =========================================================
-- 9. Delivery Assignments & Live Location Tracking
-- =========================================================
CREATE TABLE IF NOT EXISTS public.delivery_assignments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  delivery_partner_id TEXT NOT NULL REFERENCES public.delivery_partners(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'offered' CHECK (status IN ('offered', 'accepted', 'rejected', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled')),
  assigned_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  delivery_otp_hash TEXT,
  delivery_otp_attempts INTEGER NOT NULL DEFAULT 0,
  delivery_otp_max_attempts INTEGER NOT NULL DEFAULT 5,
  pickup_confirmed_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_delivery_assignments_order ON public.delivery_assignments(order_id);
CREATE INDEX IF NOT EXISTS idx_delivery_assignments_partner ON public.delivery_assignments(delivery_partner_id, status);
CREATE INDEX IF NOT EXISTS idx_delivery_assignments_assigned_by ON public.delivery_assignments(assigned_by);

CREATE TABLE IF NOT EXISTS public.delivery_otp_handoffs (
  order_id TEXT PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  encrypted_otp TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_delivery_otp_handoffs_customer ON public.delivery_otp_handoffs(customer_user_id);

CREATE TABLE IF NOT EXISTS public.delivery_locations (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  delivery_partner_id TEXT NOT NULL REFERENCES public.delivery_partners(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  heading DOUBLE PRECISION,
  speed_kmh DOUBLE PRECISION,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_delivery_locations_order_time ON public.delivery_locations(order_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_locations_partner ON public.delivery_locations(delivery_partner_id);

-- =========================================================
-- 10. Reviews, Notifications, Support
-- =========================================================
CREATE TABLE IF NOT EXISTS public.reviews (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  delivery_partner_id TEXT REFERENCES public.delivery_partners(id) ON DELETE SET NULL,
  restaurant_rating INTEGER NOT NULL CHECK (restaurant_rating BETWEEN 1 AND 5),
  delivery_rating INTEGER CHECK (delivery_rating IS NULL OR (delivery_rating BETWEEN 1 AND 5)),
  comment TEXT NOT NULL DEFAULT '',
  is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_reviews_restaurant ON public.reviews(restaurant_id, is_visible, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_customer ON public.reviews(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_reviews_partner ON public.reviews(delivery_partner_id);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  event_type TEXT NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  push_status TEXT NOT NULL DEFAULT 'queued' CHECK (push_status IN ('queued', 'sent', 'skipped_unconfigured', 'failed')),
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES public.orders(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  admin_response TEXT,
  assigned_to TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON public.support_tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_order ON public.support_tickets(order_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_assigned_to ON public.support_tickets(assigned_to);

-- =========================================================
-- 11. Earnings, Commissions, Settings & Audit Logs
-- =========================================================
CREATE TABLE IF NOT EXISTS public.platform_commissions (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'restaurant')),
  restaurant_id TEXT REFERENCES public.restaurants(id) ON DELETE CASCADE,
  commission_percent NUMERIC(5, 2) NOT NULL CHECK (commission_percent >= 0 AND commission_percent <= 100),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_platform_commissions_restaurant ON public.platform_commissions(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_platform_commissions_created_by ON public.platform_commissions(created_by);

CREATE TABLE IF NOT EXISTS public.restaurant_earnings (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  gross_amount NUMERIC(12, 2) NOT NULL,
  commission_amount NUMERIC(12, 2) NOT NULL,
  net_amount NUMERIC(12, 2) NOT NULL,
  payout_status TEXT NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending', 'settled', 'reversed')),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_restaurant_earnings_rest ON public.restaurant_earnings(restaurant_id, payout_status);

CREATE TABLE IF NOT EXISTS public.delivery_earnings (
  id TEXT PRIMARY KEY,
  delivery_partner_id TEXT NOT NULL REFERENCES public.delivery_partners(id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  base_payout NUMERIC(12, 2) NOT NULL,
  distance_bonus NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_payout NUMERIC(12, 2) NOT NULL,
  payout_status TEXT NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending', 'settled', 'reversed')),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_delivery_earnings_partner ON public.delivery_earnings(delivery_partner_id, payout_status);

CREATE TABLE IF NOT EXISTS public.platform_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_platform_settings_updated_by ON public.platform_settings(updated_by);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target ON public.admin_audit_logs(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.admin_audit_logs(actor_user_id);

-- =========================================================
-- 12. updated_at Triggers
-- =========================================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users',
    'customer_profiles',
    'addresses',
    'restaurants',
    'restaurant_verifications',
    'food_categories',
    'food_items',
    'carts',
    'cart_items',
    'delivery_partners',
    'orders',
    'payments',
    'delivery_assignments',
    'support_tickets',
    'platform_settings'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
      t, t
    );
  END LOOP;
END;
$$;

-- =========================================================
-- 13. Row Level Security & Data API Lockdown (Supabase)
-- =========================================================
-- Zabeat authenticates users via its centralized Node.js API (JWT + RBAC).
-- Enabling RLS on every public table and revoking anon/authenticated access
-- prevents accidental exposure through the Supabase Data API.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'schema_migrations',
    'roles',
    'permissions',
    'role_permissions',
    'users',
    'refresh_tokens',
    'otp_codes',
    'customer_profiles',
    'addresses',
    'uploaded_files',
    'restaurants',
    'restaurant_documents',
    'restaurant_verifications',
    'restaurant_promotions',
    'food_categories',
    'food_items',
    'food_customizations',
    'carts',
    'cart_items',
    'coupons',
    'promotional_banners',
    'delivery_partners',
    'orders',
    'order_items',
    'order_status_history',
    'coupon_redemptions',
    'payments',
    'refunds',
    'delivery_assignments',
    'delivery_otp_handoffs',
    'delivery_locations',
    'reviews',
    'notifications',
    'support_tickets',
    'platform_commissions',
    'restaurant_earnings',
    'delivery_earnings',
    'platform_settings',
    'admin_audit_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END;
$$;
