-- 004: Core Domain Gaps (Parts 15-17, 19-27) — SQLite
-- Strictly additive & non-destructive; preserves all existing rows.

-- Part 26/16: Coupon funding source, first-order-only & budget caps
ALTER TABLE coupons ADD COLUMN funding_source TEXT NOT NULL DEFAULT 'platform' CHECK (funding_source IN ('platform', 'restaurant', 'shared'));
ALTER TABLE coupons ADD COLUMN first_order_only INTEGER NOT NULL DEFAULT 0 CHECK (first_order_only IN (0, 1));
ALTER TABLE coupons ADD COLUMN budget_limit REAL;
ALTER TABLE coupons ADD COLUMN budget_used REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN discount_funding_source TEXT;

-- Part 19/20: Kitchen capacity limit & multi-branch grouping
ALTER TABLE restaurants ADD COLUMN max_concurrent_orders INTEGER;
ALTER TABLE restaurants ADD COLUMN group_id TEXT;
ALTER TABLE restaurants ADD COLUMN branch_label TEXT;

-- Part 22: Cart price snapshot to detect stale cart prices
ALTER TABLE cart_items ADD COLUMN unit_price_snapshot REAL;

-- Part 23: Address verification status
ALTER TABLE addresses ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'pin_confirmed', 'geocoded'));

-- Part 15: Payment attempts & immutable webhook event log/dedup
CREATE TABLE IF NOT EXISTS payment_attempts (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  provider TEXT NOT NULL,
  method TEXT NOT NULL,
  provider_order_id TEXT,
  provider_payment_id TEXT,
  amount REAL NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL CHECK (status IN ('initiated', 'pending', 'succeeded', 'failed', 'cancelled')),
  failure_code TEXT,
  failure_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT,
  FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_payment ON payment_attempts(payment_id, attempt_number DESC);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_order ON payment_attempts(order_id);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL DEFAULT 0 CHECK (signature_valid IN (0, 1)),
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload_sha256 TEXT NOT NULL,
  failure_reason TEXT,
  order_id TEXT,
  payment_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  processed_at TEXT,
  UNIQUE(provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_created ON payment_webhook_events(created_at DESC);

-- Part 16: Balanced double-entry financial ledger & COD reconciliation
CREATE TABLE IF NOT EXISTS financial_ledger_accounts (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'revenue', 'expense', 'equity')),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('debit', 'credit')),
  currency TEXT NOT NULL DEFAULT 'INR',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS financial_journals (
  id TEXT PRIMARY KEY,
  journal_number TEXT NOT NULL UNIQUE,
  source_module TEXT NOT NULL,
  source_reference_id TEXT,
  journal_type TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'INR',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_fin_journals_source ON financial_journals(source_module, source_reference_id);

CREATE TABLE IF NOT EXISTS financial_journal_entries (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  account_code TEXT NOT NULL,
  debit_amount REAL NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
  credit_amount REAL NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  counterparty_type TEXT,
  counterparty_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (journal_id) REFERENCES financial_journals(id) ON DELETE RESTRICT,
  FOREIGN KEY (account_code) REFERENCES financial_ledger_accounts(code) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_fin_entries_account ON financial_journal_entries(account_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fin_entries_journal ON financial_journal_entries(journal_id);

CREATE TABLE IF NOT EXISTS cod_collections (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  payment_id TEXT,
  delivery_partner_id TEXT,
  expected_amount REAL NOT NULL CHECK (expected_amount >= 0),
  collected_amount REAL NOT NULL DEFAULT 0 CHECK (collected_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'collected', 'deposited', 'disputed')),
  collected_at TEXT,
  deposited_at TEXT,
  reconciled_by TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL,
  FOREIGN KEY (delivery_partner_id) REFERENCES delivery_partners(id) ON DELETE SET NULL,
  FOREIGN KEY (reconciled_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_cod_collections_status ON cod_collections(status, created_at DESC);

-- Part 17: Failed delivery & return-to-restaurant tracking
CREATE TABLE IF NOT EXISTS delivery_failure_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  delivery_assignment_id TEXT,
  delivery_partner_id TEXT NOT NULL,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('customer_unreachable', 'wrong_address', 'customer_refused', 'vehicle_issue', 'restaurant_delay', 'safety_issue', 'other')),
  notes TEXT NOT NULL DEFAULT '',
  return_status TEXT NOT NULL DEFAULT 'none' CHECK (return_status IN ('none', 'return_initiated', 'returned_to_restaurant')),
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (delivery_assignment_id) REFERENCES delivery_assignments(id) ON DELETE SET NULL,
  FOREIGN KEY (delivery_partner_id) REFERENCES delivery_partners(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_delivery_failures_order ON delivery_failure_events(order_id);

-- Part 19: Special hours (holidays/Ramadan) & restaurant staff sub-accounts
CREATE TABLE IF NOT EXISTS restaurant_special_hours (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  special_date TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  open_time TEXT NOT NULL DEFAULT '09:00',
  close_time TEXT NOT NULL DEFAULT '23:00',
  is_closed INTEGER NOT NULL DEFAULT 0 CHECK (is_closed IN (0, 1)),
  UNIQUE(restaurant_id, special_date),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS restaurant_staff_members (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  staff_role TEXT NOT NULL CHECK (staff_role IN ('manager', 'kitchen', 'cashier')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(restaurant_id, user_id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_rest_staff_user ON restaurant_staff_members(user_id, is_active);

-- Part 20: Multi-branch restaurant groups
CREATE TABLE IF NOT EXISTS restaurant_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_rest_groups_owner ON restaurant_groups(owner_user_id);

-- Part 21: Menu schedules (breakfast/lunch/dinner/Ramadan category windows)
CREATE TABLE IF NOT EXISTS menu_schedules (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  day_of_week INTEGER CHECK (day_of_week IS NULL OR day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES food_categories(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_menu_schedules_rest ON menu_schedules(restaurant_id, category_id);

-- Part 24: Exclusion zones & serviceability audit decisions
CREATE TABLE IF NOT EXISTS delivery_exclusion_zones (
  id TEXT PRIMARY KEY,
  city TEXT NOT NULL,
  postal_code TEXT,
  reason TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_excl_zones_city ON delivery_exclusion_zones(city, is_active);

CREATE TABLE IF NOT EXISTS serviceability_decisions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  restaurant_id TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  distance_km REAL,
  serviceable INTEGER NOT NULL CHECK (serviceable IN (0, 1)),
  reason_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_serviceability_created ON serviceability_decisions(created_at DESC);

-- Part 25: Distance slabs & peak-hour/festival/weather surcharges
CREATE TABLE IF NOT EXISTS delivery_distance_slabs (
  id TEXT PRIMARY KEY,
  min_km REAL NOT NULL CHECK (min_km >= 0),
  max_km REAL NOT NULL CHECK (max_km > min_km),
  fee REAL NOT NULL CHECK (fee >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS delivery_pricing_surcharges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  surcharge_type TEXT NOT NULL CHECK (surcharge_type IN ('peak_hour', 'weather', 'festival')),
  day_of_week INTEGER CHECK (day_of_week IS NULL OR day_of_week BETWEEN 0 AND 6),
  start_time TEXT,
  end_time TEXT,
  flat_amount REAL NOT NULL DEFAULT 0 CHECK (flat_amount >= 0),
  multiplier REAL NOT NULL DEFAULT 1 CHECK (multiplier >= 1),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Part 27: Device push tokens, preferences, templates & delivery attempt logs
CREATE TABLE IF NOT EXISTS device_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  push_token TEXT NOT NULL,
  app_version TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_active_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(user_id, push_token),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT NOT NULL,
  event_category TEXT NOT NULL CHECK (event_category IN ('orders', 'payments', 'delivery', 'promotions', 'account')),
  in_app_enabled INTEGER NOT NULL DEFAULT 1 CHECK (in_app_enabled IN (0, 1)),
  push_enabled INTEGER NOT NULL DEFAULT 1 CHECK (push_enabled IN (0, 1)),
  sms_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sms_enabled IN (0, 1)),
  email_enabled INTEGER NOT NULL DEFAULT 1 CHECK (email_enabled IN (0, 1)),
  language_code TEXT NOT NULL DEFAULT 'en' CHECK (language_code IN ('en', 'hi', 'ur')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, event_category),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notification_templates (
  id TEXT PRIMARY KEY,
  template_code TEXT NOT NULL,
  event_type TEXT NOT NULL,
  language_code TEXT NOT NULL DEFAULT 'en' CHECK (language_code IN ('en', 'hi', 'ur')),
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'push', 'sms', 'email')),
  title_template TEXT NOT NULL DEFAULT '',
  body_template TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(template_code, language_code, channel)
);

CREATE TABLE IF NOT EXISTS notification_delivery_attempts (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('sent', 'logged', 'skipped_unconfigured', 'skipped_preference', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_notif_attempts_notif ON notification_delivery_attempts(notification_id);
