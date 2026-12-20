-- BUG-001: Add payout_reference column to earnings tables (preserves existing data)
ALTER TABLE public.restaurant_earnings ADD COLUMN IF NOT EXISTS payout_reference TEXT;
ALTER TABLE public.delivery_earnings ADD COLUMN IF NOT EXISTS payout_reference TEXT;
