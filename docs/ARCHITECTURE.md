# Zabeat System Architecture

## High-Level Topology

```text
Customer React Web App (web-storefront/)  Web Operations Console (admin-panel/)
  • Auth & Profile                         • Super Admin / Admin Panel
  • Discovery & Halal Filters              • Restaurant Owner Console
  • Cart, Coupons & Checkout               • Delivery Partner Console
  • Order Tracking & OTP Handoff
                 \                              /
                  v                            v
         Centralized Backend API (backend/src/app.js)
           • Security Headers, CORS, CSRF, Rate Limits
           • JWT Auth + Revocable Refresh Rotation + RBAC
           • Strict Input Validation & 10-State Order Engine
           • Server-Side Pricing, Commissions & Earnings Ledger
                        |
        +---------------+---------------+------------------+
        v                               v                  v
  SQLite / PostgreSQL          Local / S3 Storage    External Providers
  (39 normalized tables)       (magic-byte checks)   • Payment (HMAC webhooks)
                                                     • SMS / OTP
                                                     • Push (FCM v1)
                                                     • Maps / ETA (Haversine+)
```

## Backend Layering

- `src/config/env.js`: Loads `.env`, enforces required secrets in `NODE_ENV=production`, exposes typed runtime config.
- `src/db/`: Runtime database connection (`node:sqlite` for zero-dependency local dev; parity `001_initial_postgres.sql` for production PostgreSQL), idempotent migration runner, system-only RBAC seed, CLI Super Admin bootstrapper.
- `src/middleware/`: Security headers (CSP/HSTS/nosniff/XFO), allow-list CORS, sliding-window rate limiters, JWT/RBAC/permission guards, CSRF defense.
- `src/providers/`: Swappable adapters for Payments, SMS/OTP, Push Notifications (FCM), Maps/ETA, and File Storage.
- `src/services/`: Audit logging, in-app + push notifications, commission & earnings ledger.
- `src/modules/`: Self-contained vertical modules (`auth`, `customers`, `uploads`, `restaurants`, `cart`, `orders`, `payments`, `delivery`, `support`, `admin`).

## Core Domain Guarantees

1. **No Auto-Claimed Halal Certification**: New restaurants default to `approval_status = 'pending'` and `halal_status = 'unverified'`. Food items default to `pending_review`. Only admins holding `restaurants.verify_halal` can record a verified halal status with certifying authority, certificate number, and review history.
2. **Never Trust Client Payments**: Orders are priced exclusively on the server inside a database transaction. Online payment confirmation requires signed server-to-server webhooks (`/api/payments/webhook`) validated with constant-time HMAC-SHA256 against raw request bytes.
3. **Strict 10-State Order Lifecycle**: Transitions are enforced by both transition graph and caller role, with immutable entries in `order_status_history`.
4. **Verified Delivery Completion**: Delivery partners cannot mark an order `delivered` without supplying the customer's 6-digit CSPRNG delivery OTP (stored hashed with attempt limits).
