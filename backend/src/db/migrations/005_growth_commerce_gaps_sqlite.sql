-- 005: Discovery, Ads, Subscriptions, Messaging & Saved Payment Methods (Parts 34-41) — SQLite
-- Strictly additive & non-destructive; preserves all existing rows.

-- Part 34: Search synonyms & per-customer search history
CREATE TABLE IF NOT EXISTS search_synonyms (
  id TEXT PRIMARY KEY,
  term TEXT NOT NULL UNIQUE,
  synonyms_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS customer_search_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  query_text TEXT NOT NULL,
  city TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_cust_search_hist_user ON customer_search_history(user_id, created_at DESC);

-- Part 35: Restaurant Advertising & Sponsored Listings
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  placement TEXT NOT NULL CHECK (placement IN ('home_featured', 'search_top', 'banner')),
  bid_type TEXT NOT NULL CHECK (bid_type IN ('cpm', 'cpc', 'flat')),
  bid_amount REAL NOT NULL CHECK (bid_amount >= 0),
  daily_budget REAL NOT NULL CHECK (daily_budget >= 0),
  total_budget REAL NOT NULL CHECK (total_budget >= 0),
  spent_amount REAL NOT NULL DEFAULT 0 CHECK (spent_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('draft', 'pending_approval', 'active', 'paused', 'rejected', 'exhausted')),
  starts_at TEXT,
  ends_at TEXT,
  review_notes TEXT,
  reviewed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_status ON ad_campaigns(status, placement);

CREATE TABLE IF NOT EXISTS ad_events (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  user_id TEXT,
  dedup_key TEXT NOT NULL,
  ip_address TEXT,
  cost_amount REAL NOT NULL DEFAULT 0 CHECK (cost_amount >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(campaign_id, event_type, dedup_key),
  FOREIGN KEY (campaign_id) REFERENCES ad_campaigns(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ad_events_campaign ON ad_events(campaign_id, event_type);

-- Part 36: Restaurant Subscription Plans, Subscriptions & Billing Invoices
CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  monthly_price REAL NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  yearly_price REAL NOT NULL DEFAULT 0 CHECK (yearly_price >= 0),
  commission_discount_percent REAL NOT NULL DEFAULT 0 CHECK (commission_discount_percent BETWEEN 0 AND 50),
  max_menu_items INTEGER,
  max_branches INTEGER,
  features_json TEXT NOT NULL DEFAULT '[]',
  trial_days INTEGER NOT NULL DEFAULT 0 CHECK (trial_days BETWEEN 0 AND 90),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS restaurant_subscriptions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
  status TEXT NOT NULL CHECK (status IN ('trial', 'pending_payment', 'active', 'grace_period', 'cancelled', 'expired')),
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  trial_ends_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_rest_subs_rest ON restaurant_subscriptions(restaurant_id, status);

CREATE TABLE IF NOT EXISTS subscription_invoices (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'void')),
  provider_ref TEXT,
  due_at TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (subscription_id) REFERENCES restaurant_subscriptions(id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
);

-- Part 37: Customer-Restaurant Order-Scoped In-App Messaging
CREATE TABLE IF NOT EXISTS order_conversations (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  customer_user_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'flagged')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (customer_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_url TEXT,
  is_reported INTEGER NOT NULL DEFAULT 0 CHECK (is_reported IN (0, 1)),
  report_reason TEXT,
  is_hidden INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (conversation_id) REFERENCES order_conversations(id) ON DELETE CASCADE,
  FOREIGN KEY (sender_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_order_messages_conv ON order_messages(conversation_id, created_at ASC);

-- Part 41: Saved Payment Methods (MASKED DISPLAY METADATA + TOKEN REF ONLY — NEVER PAN/CVV/PIN)
CREATE TABLE IF NOT EXISTS saved_payment_methods (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  method_type TEXT NOT NULL CHECK (method_type IN ('card', 'upi', 'netbanking')),
  provider TEXT NOT NULL,
  provider_token_ref TEXT NOT NULL,
  masked_label TEXT NOT NULL,
  brand_or_handle TEXT,
  expiry_month INTEGER CHECK (expiry_month IS NULL OR expiry_month BETWEEN 1 AND 12),
  expiry_year INTEGER CHECK (expiry_year IS NULL OR expiry_year BETWEEN 2024 AND 2100),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(user_id, provider, provider_token_ref),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_saved_pm_user ON saved_payment_methods(user_id, status);
