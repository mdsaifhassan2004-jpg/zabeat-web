-- BUG-001: Add payout_reference column to earnings tables (preserves existing data)
ALTER TABLE restaurant_earnings ADD COLUMN payout_reference TEXT;
ALTER TABLE delivery_earnings ADD COLUMN payout_reference TEXT;
