# Zabeat — Prioritized Implementation Roadmap

> Incremental, non-breaking roadmap organized into Categories **A–H**. **No application code changes have been made yet** — awaiting your approval before starting Phase 1.

---

## A. Critical Missing Functionality / Defects (Do First — Week 1)

| Order | Task | Files Affected | DB / API Changes | Tests Required | Risk |
|---:|---|---|---|---|---|
| 1 | **Fix BUG-001 (`payout_reference` crash)** | `002_earnings_payout_reference_{sqlite,postgres}.sql`, `admin.routes.js` | `ALTER TABLE restaurant_earnings ADD COLUMN payout_reference TEXT; ALTER TABLE delivery_earnings ADD COLUMN payout_reference TEXT;` | Integration test for `POST /api/admin/finance/settlements/:type/:id/settle` (pending/settled/reversed/404) | Low |
| 2 | **Fix BUG-002 (Reset verified flags on contact change)** | `backend/src/modules/auth/auth.routes.js:453–470` | None | Auth test confirming `emailVerified=false` after email change | Low |
| 3 | **Fix BUG-003 (Atomic coupon redemption inside transaction)** | `backend/src/modules/orders/orders.routes.js:275,350–355` | None | Concurrent 2-request single-use coupon test | Low |
| 4 | **Fix BUG-004 (Flutter single-flight token refresh)** | `customer_app/lib/src/services/api_client.dart:107–122` | None | Widget/unit test with 2 concurrent 401 responses | Low |
| 5 | **Implement Real S3 / Cloudflare R2 Storage Adapter (`MOD-028`)** | `backend/src/providers/storageProvider.js`, `backend/package.json` | None | Upload/read/private ACL test against S3 mock/staging bucket | Medium |
| 6 | **Implement Real SMS (MSG91/Twilio) & FCM v1 HTTP Calls (`MOD-019`)** | `backend/src/providers/smsOtpProvider.js`, `pushNotificationProvider.js` | None | Mocked HTTP unit test + staging sandbox OTP/push test | Medium |

## B. High-Priority Missing Functionality (Weeks 2–3)

| Order | Task | Files Affected | DB / API Changes | Tests Required | Risk |
|---:|---|---|---|---|---|
| 7 | **DB Readiness Probe + Outbound Fetch Timeouts (`BUG-010`, `P61-010`, `BUG-007`)** | `support.routes.js`, `paymentProvider.js`, `orders.routes.js` | `GET /api/health` checks `SELECT 1` | Health test + timeout/notify failure isolation test | Low |
| 8 | **Fix Refund Error Handling & Stripe Signature Parser (`BUG-005`, `BUG-006`)** | `paymentProvider.js`, `payments.routes.js` | None | Unit tests for Razorpay refund failure & webhook signatures | Low |
| 9 | **Add `service_areas` Reference Table (Bhagalpur → Bihar rollout, `P60-015`, `P63-012`)** | `003_service_areas_{sqlite,postgres}.sql`, `restaurants.routes.js`, `admin.routes.js` | New `service_areas` table + `GET/POST/PATCH /api/admin/service-areas` | City enable/disable & checkout eligibility test | Low |
| 10 | **Add Transactional `outbox_events` Table + Worker (`P62-010`)** | `004_outbox_*.sql`, `services/outboxService.js`, `worker.js` | New `outbox_events` table | Duplicate/retry/DLQ recovery test | Medium |
| 11 | **Privacy, Consent, DSAR Export & Deletion Workflow (`MOD-034`, `P63-008`)** | `005_privacy_*.sql`, `customers.routes.js`, `admin.routes.js` | `user_consents`, `data_retention_policies`, `GET /api/me/export`, `POST /api/me/delete-request` | Anonymization preserving order/tax history test | Medium |
| 12 | **Admin Sub-Roles (`finance_admin`, `support_admin`, `halal_verifier`) + User-Role API (`MOD-024`)** | `seedSystem.js`, `admin.routes.js`, `adminOperations.js` | `PATCH /api/admin/users/:id/role` | Negative RBAC matrix test per sub-role | Low |

## C. Medium-Priority Improvements (Weeks 4–6)
- Fix N+1 queries in `GET /api/orders`, `GET /api/partner/restaurants/:id/orders`, and `buildCartSummary` (`DB-004`).
- Add Redis for distributed rate limiting (`rateLimiter.js`), SSE pub/sub (`orderEventBus`), and read-through catalog caching (`P61-006`, `P61-009`).
- Add OpenAPI 3.1 spec + API versioning path strategy (`/api/v1` alias) + min mobile app version check (`P60-012`).
- Fix `BUG-008` (delivery error wording), `BUG-009` (audit metadata allowlist), and migrate `customer_app` imports from deprecated `material.dart` when ready (`SEC-014`).
- Add double-entry GL ledger & GST invoice export (`MOD-013`), coupon edit/delete UI, fuzzy duplicate restaurant detection (`P63-005`), and support ticket attachments (`MOD-023`).
- Responsive mobile drawer for `admin-panel/` (`MOD-036`).

## D. Low-Priority Improvements (Post-Pilot)
- Loyalty points & referral engine (`MOD-021`).
- Blue-green / canary deployment automation (`P60-017`, `P60-018`).
- Full internal performance/reliability/data-governance management APIs (`P61-001`, `P62-015`, `P63-010`, `P63-013`).
- Cost-per-order analytics dashboard (`P61-013`).

## E. External Provider Configuration (Required by User Before Go-Live)
- Managed PostgreSQL (`DB_CLIENT=postgres`, `DATABASE_URL`, CA cert, automated backups + PITR).
- Payment gateway (`PAYMENT_PROVIDER=razorpay`, test keys -> live keys, webhook secret) + `razorpay_flutter` SDK.
- SMS/OTP (`SMS_PROVIDER=msg91` or `twilio`, API key, DLT template IDs for India).
- Firebase Cloud Messaging (`FCM_*` + `google-services.json` / `GoogleService-Info.plist`).
- S3 / Cloudflare R2 bucket (primary + Object Lock backup bucket + CDN domain).
- Google Maps / Mapbox API key + `google_maps_flutter` / `geolocator`.
- Production domain + TLS certificate (Nginx / Caddy / Cloudflare).

## F. Security Fixes
- **SEC-001:** Configure Android release keystore (`key.properties`) outside Git.
- **SEC-002:** Enable `flutter_secure_storage` in `customer_app/pubspec.yaml`.
- **SEC-003:** Clear `email_verified_at`/`phone_verified_at` on change.
- **SEC-004:** Gate `X-Forwarded-For` behind `TRUST_PROXY` + add per-account login lockout.
- **SEC-005:** Enforce strict PostgreSQL TLS (`rejectUnauthorized: true` + CA cert).
- **SEC-008:** Add PostgreSQL append-only trigger on `admin_audit_logs` + log failed logins.
- **SEC-010:** Evaluate `HttpOnly; Secure; SameSite=Strict` cookie sessions for Admin Panel.

## G. Performance Improvements
- Batch SQL lookups (remove N+1 on orders & cart).
- Add PG `statement_timeout` (`10s`–`15s`) in `connection.js`.
- Image compression/thumbnails/WebP + CDN caching headers.
- k6 baseline suite (`tests/perf/`) run against staging PostgreSQL before Bhagalpur pilot.

## H. Testing, CI/CD & Deployment Work
- Add `.github/workflows/ci.yml`: Node tests on **SQLite AND PostgreSQL 16**, `npm audit`, `node --check` on `admin-panel/`, `flutter analyze`, `flutter test`.
- Add `Dockerfile` + `docker-compose.yml` (staging) + GitHub Environments approval gate for prod.
- Close remaining **43 untested backend routes** (prioritizing settlements, OTP/password reset, cart/address PATCH/DELETE, admin assign/roles/status).
- Write Playwright E2E smoke test for Admin/Restaurant/Delivery web portals.
- Write formal backup/DR runbook with scheduled `pg_dump` + tested restore drill (`P59-014`, `P59-023`).
- Approve ADR confirming **Node.js monolith** instead of Java 21 / Spring Boot (`P59-025`, `P60-025`).
