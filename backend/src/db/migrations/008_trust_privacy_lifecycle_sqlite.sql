-- 008: Device Security, Retention Policies, Fraud/Trust & Lifecycle Automation (Parts 42-45) — SQLite
-- Strictly additive & non-destructive; preserves all existing rows.

-- Part 42: Registered Devices & Customer Security Event Log
CREATE TABLE IF NOT EXISTS customer_devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_fingerprint TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web', 'windows', 'other')),
  is_trusted INTEGER NOT NULL DEFAULT 0 CHECK (is_trusted IN (0, 1)),
  last_ip TEXT,
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(user_id, device_fingerprint),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_cust_devices_user ON customer_devices(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_security_events_user ON security_events(user_id, created_at DESC);

-- Part 43: Configurable Data Retention Policies
CREATE TABLE IF NOT EXISTS data_retention_policies (
  domain_key TEXT PRIMARY KEY,
  retention_days INTEGER NOT NULL CHECK (retention_days BETWEEN 7 AND 3650),
  action_mode TEXT NOT NULL DEFAULT 'archive_or_purge' CHECK (action_mode IN ('archive_or_purge', 'anonymize', 'retain_legal')),
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Part 44: Customer Risk Profiles & Fraud Alerts
CREATE TABLE IF NOT EXISTS risk_profiles (
  user_id TEXT PRIMARY KEY,
  risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  risk_level TEXT NOT NULL DEFAULT 'low' CHECK (risk_level IN ('low', 'medium', 'high', 'blocked')),
  flags_json TEXT NOT NULL DEFAULT '[]',
  evaluated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fraud_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  rule_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  details_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'confirmed_fraud', 'dismissed')),
  resolution_notes TEXT,
  resolved_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_fraud_alerts_status ON fraud_alerts(status, severity, created_at DESC);

-- Part 45: Lifecycle & Retention Automation Campaigns
CREATE TABLE IF NOT EXISTS lifecycle_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  segment_key TEXT NOT NULL CHECK (segment_key IN ('no_order_yet', 'new_users', 'repeat_customers', 'at_risk_30d', 'churned_60d')),
  title TEXT NOT NULL,
  message_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'completed')),
  last_sent_count INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
