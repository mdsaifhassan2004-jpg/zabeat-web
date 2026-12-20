-- 007: API Docs, Food Allergens/Fees, Tax Rules & Checkout Sessions (Parts 1-14) — SQLite
-- Strictly additive & non-destructive; preserves all existing rows.

-- Part 10/11: Food allergen tags & packaging/platform fee columns
ALTER TABLE food_items ADD COLUMN allergens_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE food_items ADD COLUMN packaging_fee REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN packaging_fee REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN platform_fee REAL NOT NULL DEFAULT 0;

-- Part 11: Configurable GST / Tax Rules (food, delivery, packaging, platform)
CREATE TABLE IF NOT EXISTS tax_rules (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  applies_to TEXT NOT NULL CHECK (applies_to IN ('food', 'delivery', 'packaging', 'platform')),
  rate_percent REAL NOT NULL CHECK (rate_percent BETWEEN 0 AND 40),
  hsn_sac_code TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  effective_from TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Part 13: Checkout Sessions with Expiring Server-Side Price Lock
CREATE TABLE IF NOT EXISTS checkout_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  cart_id TEXT,
  restaurant_id TEXT NOT NULL,
  address_id TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cod', 'upi', 'online', 'card')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'expired', 'cancelled')),
  pricing_snapshot_json TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  total_amount REAL NOT NULL CHECK (total_amount >= 0),
  expires_at TEXT NOT NULL,
  order_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  FOREIGN KEY (address_id) REFERENCES addresses(id) ON DELETE RESTRICT,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_user ON checkout_sessions(user_id, created_at DESC);
