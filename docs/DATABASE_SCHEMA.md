# Zabeat Database Schema

Schema files:
- Local SQLite runtime: `backend/src/db/migrations/001_initial_sqlite.sql`
- Production PostgreSQL DDL: `backend/src/db/migrations/001_initial_postgres.sql`

## Entity Groups

1. **Identity & Access**: `roles`, `permissions`, `role_permissions`, `users`, `refresh_tokens`, `otp_codes`, `customer_profiles`, `addresses`.
2. **Uploads**: `uploaded_files` (tracks `visibility = public | private`, MIME, SHA-256, uploader ownership).
3. **Restaurants & Halal Compliance**: `restaurants`, `restaurant_documents`, `restaurant_verifications`, `restaurant_promotions`.
4. **Menu & Catalog**: `food_categories`, `food_items`, `food_customizations`.
5. **Shopping & Orders**: `carts`, `cart_items`, `orders`, `order_items`, `order_status_history`.
6. **Payments & Refunds**: `payments`, `refunds`.
7. **Coupons & Marketing**: `coupons`, `coupon_redemptions`, `promotional_banners`.
8. **Delivery & Tracking**: `delivery_partners`, `delivery_assignments`, `delivery_otp_handoffs`, `delivery_locations`.
9. **Engagement & Support**: `reviews`, `notifications`, `support_tickets`.
10. **Finance & Governance**: `platform_commissions`, `restaurant_earnings`, `delivery_earnings`, `platform_settings`, `admin_audit_logs`, `schema_migrations`.

## Integrity Controls

- Foreign keys enforced (`PRAGMA foreign_keys = ON` in SQLite; native constraints in PostgreSQL).
- `CHECK` constraints enforce valid enums, non-negative prices/amounts, ratings `1..5`, coordinate ranges, and email-or-phone presence.
- Unique constraints prevent duplicate coupon redemption per order, duplicate reviews per order, duplicate earnings records per order, duplicate provider payment IDs, and duplicate idempotency keys.
- Indexes cover discovery (`approval_status`, `halal_status`, `is_active`, `city`), order timelines, location tracking timestamps, notification unread queues, and audit log lookups.
