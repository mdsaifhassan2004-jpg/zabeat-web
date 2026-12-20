# Zabeat — Implementation Status Report

This report provides file-by-file, route-by-route, and table-by-table traceability for every requirement in [MASTER_REQUIREMENTS_CHECKLIST.md](./MASTER_REQUIREMENTS_CHECKLIST.md) (`133` total requirements: `97` from the supplied 137-page PDF Parts 59–63 + `36` core platform module requirements from Phase 3).

---

## Executive Snapshot

- **Architecture PDF Scope:** `Screenshot_20261215-184453.pdf` (137 pages) contains **Parts 59–63** (Backup/DR, CI/CD & Release, Performance/Scalability, Reliability/HA, Data Governance). Parts 1–58 are cross-referenced but **absent** from the supplied PDF.
- **Actual Stack:** Node.js `>=22.13.0` ES-module monolith (`pg@8.23.1` + `node:sqlite`), vanilla JS SPA (`admin-panel/`), Flutter `customer_app` (`http@^1.7.0`). The PDF references **Java 21 / Spring Boot**, requiring an explicit ADR (`P59-025`, `P60-025`).
- **Counts:** **16** `IMPLEMENTED AND VERIFIED`, **2** `IMPLEMENTED BUT NOT VERIFIED`, **41** `PARTIALLY IMPLEMENTED`, **63** `MISSING`, **9** `BLOCKED BY EXTERNAL CONFIGURATION`, **0** `NOT APPLICABLE`, **2** `NEEDS ARCHITECTURE DECISION` (**Total: 133**).
- **Critical Defect Discovered During Trace:** `POST /api/admin/finance/settlements/:type/:id/settle` (`admin.routes.js:631`) updates `payout_reference` on `restaurant_earnings` and `delivery_earnings`, **but `payout_reference` does not exist** in `001_initial_postgres.sql`, `001_initial_sqlite.sql`, or live `backend/data/zabeat.sqlite`.

---

## Section A — PDF Requirements (Parts 59–63) Detailed Trace

### Part 59: Backup, DR, Business Continuity & Restoration (pp. 1–37)

| Req ID | Page | Status | Actual Implementation & Files | API / DB | Test Evidence | Missing Work |
|---|---|---|---|---|---|---|
| P59-001..004 | pp. 4–12, 28–36 | MISSING | No backup orchestrator, scheduler, or `backup_*` tables exist. Only manual guidance in `docs/DEPLOYMENT.md`. | None | None | Implement backup scheduling (managed PG automated backups + cron `pg_dump` script). |
| P59-005..007 | pp. 8–11, 36 | BLOCKED BY EXTERNAL CONFIGURATION | `backend/.env` uses `DB_CLIENT=sqlite` and `STORAGE_PROVIDER=local`; cloud PG/S3 not active. | `backend/.env`, `docs/DEPLOYMENT.md` | None | Enable `DB_CLIENT=postgres`, Supabase/RDS PITR/WAL, S3 versioning + offsite copy. |
| P59-008 | pp. 6–7, 36 | PARTIALLY IMPLEMENTED | Code & `.env.example` versioned in Git (`8ac86e2`). No runtime snapshot/export of `platform_settings` or gateway config. | `platform_settings`, `.env.example` | Git push verified | Add automated config export & IaC repository once infra exists. |
| P59-009 | pp. 12–13, 36 | MISSING | No retention policy configuration or legal-hold linkage exists. | None | None | Define retention schedule & document legal hold vs privacy erasure coordination. |
| P59-010..012 | pp. 13–15, 36 | BLOCKED BY EXTERNAL CONFIGURATION | Local disk backup only (`zabeat special` manual copy). No encrypted separate bucket, Object Lock, or secondary region. | None | Manual integrity check on copy only | Provision encrypted offsite bucket with Object Lock / cross-region replication. |
| P59-013..019 | pp. 19–25, 30–37 | MISSING | No backup catalog, checksum verifier, failure alerter, recovery orchestrator, partial/full restore scripts, or post-restore reconciliation job. | None | None | Build/adopt backup verification script + restore test checklist + Razorpay reconciliation runbook. |
| P59-020 | pp. 17–19, 30–32 | PARTIALLY IMPLEMENTED | `docs/DEPLOYMENT.md` outlines backup basics only; no formal DR plan modes or escalation owners. | `docs/DEPLOYMENT.md` | None | Write DR runbook (`backup-and-restore` mode initially) with recovery sequence & contacts. |
| P59-021 | pp. 25–26, 37 | PARTIALLY IMPLEMENTED | Payment unconfigured returns 503 safely without faking success; push/SMS failures don't block orders (`notificationService.js`, `orders.routes.js:132`). Maps uses Haversine fallback. | `paymentProvider.js`, `notificationService.js`, `mapsProvider.js` | `orders.payments.test.js` | Document degraded-mode playbooks for DB, discovery & SMS outages. |
| P59-022..024 | pp. 15–17, 27–36 | MISSING | No RTO/RPO measurement, DR drill logs, or separate restore-approval workflow. | None | None | Define realistic initial RTO/RPO targets and run staging restore drill. |
| P59-025 | pp. 32–33, 37 | NEEDS ARCHITECTURE DECISION | PDF suggests Java 21 / Spring Boot / Terraform / AWS KMS; repo is Node.js `>=22.13.0` + Supabase/PG. | `backend/package.json` | N/A | Approve ADR confirming Node.js + managed PG/S3 backup strategy (no Java rewrite). |

### Part 60: Deployment, CI/CD, Release & Environment Management (pp. 38–66)

| Req ID | Page | Status | Actual Implementation & Files | API / DB | Test Evidence | Missing Work |
|---|---|---|---|---|---|---|
| P60-001 | pp. 41–42, 65 | PARTIALLY IMPLEMENTED | GitHub monorepo live (`main` at `8ac86e2`). No branch protection rules/PR templates/develop or release branch policy in repo. | `.gitignore`, GitHub `main` | Push verified | Configure GitHub branch protection & PR checks. |
| P60-002..003 | pp. 42–43, 64–65 | MISSING | No `.github/` workflows directory exists. Zero automated CI or CD pipelines. | None | None | Add GitHub Actions (`npm test`, `flutter analyze`, `flutter test`, `npm audit`, build). |
| P60-004..005 | pp. 43–45, 64 | MISSING | No Dockerfile, container build, artifact registry (GHCR/ECR), or immutable artifact metadata. | None | None | Containerize backend & publish commit-tagged images to GHCR/host registry. |
| P60-006..007 | pp. 45–47, 64 | PARTIALLY IMPLEMENTED | `backend/.env.example` documents env vars; `env.js:52–60` enforces 32+ char `JWT_SECRET` in `production`. No staging/prod environments provisioned yet; `backend/.env` is `development`. | `backend/src/config/env.js`, `backend/.env.example` | Code inspected | Provision separate Dev, Staging & Production DBs/secrets/buckets in secret manager. |
| P60-008..010 | pp. 47–51, 59–61 | MISSING | No Docker/compose/ECS manifest, release registry, or deployment approval workflow. | None | None | Add `Dockerfile` + GitHub Environments approval gate for production. |
| P60-011 | pp. 51–52, 60, 64 | PARTIALLY IMPLEMENTED | `backend/src/db/migrate.js` tracks `schema_migrations` inside transactions! **Missing:** checksum validation, down/compatibility checks, drift detection (caught missing `payout_reference` col!). | `schema_migrations`, `migrate.js` | Runs on every test harness | Add migration checksums, CI migration test on Postgres, and `002_*` migration rule. |
| P60-012 | p. 52, 65 | MISSING | Routes use unversioned `/api/...` (no `/api/v1/`), no deprecation headers, no min mobile version policy. | `backend/src/app.js` | None | Add `/api/config/public` min-app-version field & API compatibility policy. |
| P60-013 | pp. 52–53, 65 | PARTIALLY IMPLEMENTED | `customer_app/pubspec.yaml` has `version: 1.0.0+1`; **blocker:** `android/app/build.gradle.kts:36` signs release with **debug keys**. | `build.gradle.kts`, `pubspec.yaml` | `flutter test` 17/17 | Add release keystore via `key.properties` (outside Git) & verify `appbundle --release`. |
| P60-014 | pp. 53–54, 65 | MISSING | No feature-flag framework (only `platform_settings` booleans like `delivery_otp_required`). | `platform_settings` | None | Add lightweight feature-flag table or keys in `platform_settings` if progressive rollout needed. |
| P60-015 | p. 54, 65 | PARTIALLY IMPLEMENTED | Restaurants/addresses have `city`, `state`, `postal_code`; `?city=` filter exists (`restaurants.routes.js:167`). **Missing:** `cities`/`service_areas` enable/disable config table for Bhagalpur → Bihar rollout. | `restaurants`, `addresses` | Filter code inspected | Add `service_areas` config for district/city launch gating. |
| P60-016..019 | pp. 48, 54–55, 64 | MISSING | No rolling/blue-green/canary/rollback automation or deployment records. | None | None | Document host-level rolling restart & image-tag rollback runbook. |
| P60-020 | pp. 55–56, 60, 64 | PARTIALLY IMPLEMENTED | `GET /api/health` exists (`support.routes.js:8`), **but does NOT ping DB** (`SELECT 1`) or report dependency connectivity errors. | `GET /api/health` | 200 OK benchmarked | Enhance `/api/health` (or add `/api/health/ready`) with DB `SELECT 1` check. |
| P60-021..024 | pp. 56–58, 63, 66 | MISSING / PARTIAL | No dependency registry, maintenance windows, or deploy analytics; basic deploy notes in `docs/DEPLOYMENT.md`. | `docs/DEPLOYMENT.md` | None | Expand deployment runbook with rollback & smoke-test checklist. |
| P60-025 | pp. 43, 62 | NEEDS ARCHITECTURE DECISION | PDF prescribes Java 21 / Spring Boot / Flyway / Maven vs actual Node.js `>=22.13.0` + `migrate.js`. | `backend/package.json` | N/A | Approve Node.js monolith ADR instead of rewriting to Java. |

### Part 61: Performance Engineering, Capacity Planning & Scalability (pp. 67–93)

| Req ID | Page | Status | Actual Implementation & Files | Missing Work |
|---|---|---|---|---|
| P61-001..003 | pp. 68–75, 92 | MISSING | No k6 / JMeter / workload scripts or performance test tables. | Add k6 scripts in `tests/perf/` for browsing, checkout & peak-load staging tests. |
| P61-004 | pp. 71–72, 75–76 | PARTIALLY IMPLEMENTED | Single-request in-memory SQLite benchmark recorded (`/api/health` 51.8ms cold, `/api/restaurants` 2.69ms, `/api/coupons` 1.56ms). No p95/p99 load benchmark on PostgreSQL. | Run baseline p50/p95/p99 benchmark against staging Postgres. |
| P61-005 | pp. 76–78, 92 | PARTIALLY IMPLEMENTED | PG schema has **71 indexes** (all FKs covered); SQLite has **37 indexes** (34 missing FK indexes). **N+1 queries** found in `orders.routes.js:426` (`GET /api/orders`), `restaurants.routes.js:724` (`GET /api/partner/restaurants/:id/orders`), `cart.routes.js:68` (per-customization DB lookup). | Fix N+1 queries with JOIN/batch `IN (...)`; run `EXPLAIN ANALYZE` on PG staging; add missing SQLite indexes if SQLite used beyond dev. |
| P61-006 | p. 78, 92 | MISSING | No Redis or server-side cache layer (public catalog/categories/config hit DB every request). | Evaluate Redis / HTTP Cache-Control only after PG staging load measurements justify it. |
| P61-007 | pp. 78–79, 92 | MISSING | No background job queue (notifications sent inline or fire-and-forget `.catch(() => {})`; broadcast loops sequentially over all users in `admin.routes.js:745`). | Introduce queue/worker (BullMQ/pg-boss) for broadcasts, push/SMS, reports & webhooks. |
| P61-008 | pp. 79–80, 92 | PARTIALLY IMPLEMENTED | Accepts PNG/JPEG/WEBP up to 5 MB with `Cache-Control: public, max-age=86400`. No resizing, thumbnails, WebP/AVIF conversion, or CDN. | Move uploads to S3/R2 + CDN + thumbnail/compression pipeline. |
| P61-009 | pp. 80–81, 92 | PARTIALLY IMPLEMENTED | API auth uses stateless JWT; **BUT 3 stateful in-memory traps block horizontal scaling:** `rateLimiter.js` (`Map`), `orders.routes.js:27` (`orderEventBus` EventEmitter for SSE), and local disk `storageProvider.js`. | Move rate-limiter & SSE pub/sub to Redis (or PG `LISTEN/NOTIFY`) and files to S3/R2 before multi-instance scaling. |
| P61-010 | pp. 81–82, 92 | PARTIALLY IMPLEMENTED | Global/auth/otp rate limiters + body size caps exist; **no outbound `fetch()` timeouts** (`AbortSignal.timeout`) in `paymentProvider.js:65,146,180`, no circuit breakers or load shedding. | Add `AbortSignal.timeout(8000)` to all external `fetch` calls & request timeouts on HTTP server. |
| P61-011..014 | pp. 82–89, 92 | MISSING | No capacity forecasting, regression detection, cost-per-order tracking, or readiness report engine. | Document Bhagalpur -> Bihar sizing sheet once real staging metrics exist. |
| P61-015 | pp. 83, 92 | PARTIALLY IMPLEMENTED | Single codebase supports `city`/`state` filtering; needs configurable `service_areas` table. | Add `service_areas` reference table + admin UI. |
| P61-016 | pp. 85, 90, 92 | PARTIALLY IMPLEMENTED | `seedSystem.js` seeds zero fake PII; tests use synthetic in-memory fixtures & `sandbox_hmac`. | Add anonymized seed generator strictly gated to `NODE_ENV=test/staging` for perf testing. |

### Part 62: Reliability Engineering, HA, Fault Tolerance & Resilience (pp. 94–118)

| Req ID | Page | Status | Actual Implementation & Files | Missing Work |
|---|---|---|---|---|
| P62-001..004 | pp. 96–100, 117 | MISSING | No criticality register, SLOs, error-budget tracking, or HA multi-AZ/standby config. Single Node process & single DB. | Document criticality/SLOs & configure managed PG HA + >=2 app instances at launch scale. |
| P62-005 | pp. 100–101, 117 | PARTIALLY IMPLEMENTED | `notificationService.js` isolates push errors; `orders.routes.js:132` runs notification fire-and-forget. **Bug/Gap:** `orders.routes.js:376,384` `await`s `notifyUser` on order placement (DB insert failure could abort 201 after commit!). | Wrap post-commit `notifyUser` calls safely so notification failures never return 500 on a committed order. |
| P62-006 | p. 101, 117 | MISSING | No circuit breakers for Razorpay, SMS, FCM, or Maps. | Add lightweight circuit breaker around external HTTP calls. |
| P62-007 | p. 102, 117 | PARTIALLY IMPLEMENTED | Flutter `api_client.dart` has `20s` timeout; backend PG pool has `10s` `connectionTimeoutMillis`; **missing** outbound `fetch` timeouts in `paymentProvider.js` & retry/backoff policies. | Add outbound `AbortSignal.timeout`, keep payment initiation non-auto-retried without idempotency. |
| P62-008 | pp. 102–103, 117 | **IMPLEMENTED AND VERIFIED** | `orders.routes.js:310–374` atomic DB transaction for order + items + history + coupon + payment + cart clear; `orderStateMachine.js` enforces allowed transitions + roles. Verified by `orders.payments.test.js` & `delivery.otp.test.js`. | Fix coupon-limit race inside transaction (see `MOD-020`). |
| P62-009 | p. 104, 117 | PARTIALLY IMPLEMENTED | `POST /api/orders` supports `Idempotency-Key`; webhook deduplicates by `provider_payment_id`; earnings use `ON CONFLICT (order_id) DO NOTHING`. **Missing:** idempotency keys for `refund`, `cancel`, `retry`, `assign-delivery`, and request fingerprinting/TTL cleanup. | Extend idempotency guard to refunds & payment retries; fix concurrent `POST /api/orders` UNIQUE conflict error handling. |
| P62-010 | pp. 104–105, 117 | MISSING | No transactional outbox table, durable consumer acks, DLQ, or replay mechanism (`orderEventBus` is volatile in-memory). | Add `outbox_events` table + background dispatcher worker when async scale grows. |
| P62-011 | pp. 105–106, 117 | MISSING | No automated failover coordinator. | Rely on managed DB/host health failover once deployed. |
| P62-012 | pp. 106–107, 117 | PARTIALLY IMPLEMENTED | `server.js:19–25` handles graceful `SIGINT`/`SIGTERM` shutdown. **Missing:** drain timeout, SSE socket closure on shutdown, process manager config (PM2/systemd/K8s). | Close open SSE streams cleanly on shutdown; add PM2/Docker health restart policy. |
| P62-013 | pp. 107–108, 117 | PARTIALLY IMPLEMENTED | Safe fail on unconfigured payments (503) & push (`skipped_unconfigured`). **Gap:** Razorpay refund failure in `paymentProvider.js:202–205` silently returns `status: 'pending'` with `providerRefundId: null` instead of surfacing error details. | Return explicit refund failure/retry state & persist gateway error metadata (redacted). |
| P62-014..015 | pp. 108–114 | MISSING | No dependency reliability register, SEV-1..SEV-4 incident registry, or reliability review APIs. | Document external dependencies & incident response runbook. |
| P62-016 | pp. 111–112, 117 | PARTIALLY IMPLEMENTED | Automated tests cover unconfigured gateway, invalid signature, amount mismatch, cancel/retry, and invalid order transitions (`orders.payments.test.js`). No DB disconnect or chaos tests. | Add fault-injection tests for Razorpay timeout/500 & concurrent duplicate orders. |

### Part 63: Data Governance, Quality, Lifecycle & Integrity (pp. 119–137)

| Req ID | Page | Status | Actual Implementation & Files | Missing Work |
|---|---|---|---|---|
| P63-001..003 | pp. 121–124, 136 | MISSING | No data ownership register, classification labels, or automated data quality engine. | Document domain ownership & classification matrix (`Public` / `Internal` / `Confidential` / `Highly Restricted`). |
| P63-004 | pp. 124–125, 136 | PARTIALLY IMPLEMENTED | Strong input validator (`validator.js`), DB `CHECK` constraints (`90`), and state machine (`orderStateMachine.js`). **Gap:** `POST /api/auth/register` / `PATCH /api/auth/me` don't reset verification timestamp on email/phone edit; `PATCH /api/admin/food-items/:id` logs raw `ctx.body` to audit metadata. | Reset `email_verified_at`/`phone_verified_at` when changed; sanitize audit payloads. |
| P63-005 | pp. 125–126, 136 | PARTIALLY IMPLEMENTED | Exact `UNIQUE` constraints prevent duplicate email/phone/slug/coupon/review/order_number (`20` UNIQUEs). No fuzzy duplicate detection for restaurant names/addresses. | Add fuzzy match check on restaurant onboarding review in Admin Panel. |
| P63-006 | p. 125, 136 | **IMPLEMENTED AND VERIFIED** | Backend is authoritative source for prices, customizations, coupons, tax, delivery fee, commission & payment status (`cart.routes.js`, `orders.routes.js`, `payments.routes.js`). Verified by `orders.payments.test.js`. | None for core pricing integrity (fix coupon race in `MOD-020`). |
| P63-007..010 | pp. 126–129, 136 | MISSING | No data lifecycle/archival/legal-hold/correction-request/lineage tables or jobs. | Define retention/archival policy (7–8y India tax/GST for orders/payments vs PII anonymization). |
| P63-011 | p. 129, 136 | PARTIALLY IMPLEMENTED | `docs/DATABASE_SCHEMA.md` & `docs/API_DOCUMENTATION.md` exist, but drift from live code (missing `password/change`, `payments/retry`, `payments/cancel`, `settlements/:type/:id/settle`, `payout_reference` defect). | Keep single OpenAPI + auto-generated schema dictionary in sync. |
| P63-012 | p. 130, 136 | PARTIALLY IMPLEMENTED | `customer_app/lib/src/core/indian_states.dart` hardcodes 28 states + 8 UTs client-side; backend stores free-text `city`/`state`/`country`. | Add backend `reference_regions` / `service_areas` table for Bihar expansion. |
| P63-013 | pp. 130–131, 137 | MISSING | No data-quality report generator. | Add optional admin integrity check query (orphans, missing coords, unverified docs). |
| P63-014..015 | pp. 134–137 | **IMPLEMENTED AND VERIFIED** | Single unified schema (`39` tables in both PG & SQLite), unified audit (`admin_audit_logs`), unified auth/RBAC — zero duplicate databases/audit stores. | Maintain single-schema discipline when adding future tables. |

---

## Section B — Core Platform Modules (`MOD-001`..`MOD-036`) Trace

| Req ID | Module | Status | Key Source Files & Notes |
|---|---|---|---|
| MOD-001 | Auth & Identity | **IMPLEMENTED AND VERIFIED** | `auth.routes.js`, `crypto.js`, `auth.js` — tested in `auth.test.js` (scrypt N=16384, JWT HS256, refresh rotation, logout revocation, role escalation blocked). |
| MOD-002 | Auth OTP / Live SMS | **BLOCKED BY EXTERNAL CONFIGURATION** | `auth.routes.js:176–381`, `smsOtpProvider.js` — endpoint logic verified in `auth.test.js`, **but `smsOtpProvider.js` has no real Twilio/MSG91 HTTP implementation yet** (returns `skipped_unconfigured` / `dev_logged`). |
| MOD-003 | Auth Hardening Gaps | **MISSING** | No account-level brute-force lockout / failed-login counter; `PATCH /api/auth/me` (`auth.routes.js:453–470`) does not reset `email_verified_at` / `phone_verified_at` on email/phone change. |
| MOD-004 | Customer Management | **IMPLEMENTED BUT NOT VERIFIED** | `customers.routes.js` (`addresses` CRUD, `notifications`, `recently-ordered`) works in Flutter (`zabeat_app_test.dart`), **but `PATCH/DELETE /api/addresses/:id`, `POST /api/notifications/*/read`, and `GET /api/customers/recently-ordered` lack backend automated tests**. |
| MOD-005 | Restaurant Onboarding | **IMPLEMENTED AND VERIFIED** | `restaurants.routes.js:348–492`, `admin.routes.js:132–302` — tested in `restaurants.halal.test.js`. |
| MOD-006 | Halal Verification | **IMPLEMENTED AND VERIFIED** | `restaurants.routes.js:495–520,582,642`, `admin.routes.js:223–283` — owners cannot self-verify; tested in `restaurants.halal.test.js`. |
| MOD-007 | Restaurant & Menu Mgmt | **IMPLEMENTED AND VERIFIED** | `restaurants.routes.js:522–798`, `admin-panel/src/views/restaurantPortal.js` — promotions/orders endpoints need additional backend tests (see `API_AUDIT_REPORT.md`). |
| MOD-008 | Cart & Checkout | **IMPLEMENTED AND VERIFIED** | `cart.routes.js`, `orders.routes.js:216–404` — server-calculated math tested in `orders.payments.test.js` & `zabeat_app_test.dart`. (`PATCH/DELETE /api/cart/items/:id` lack direct backend test coverage.) |
| MOD-009 | Order Management | **IMPLEMENTED AND VERIFIED** | `orders.routes.js`, `orderStateMachine.js` — accept/reject, transitions, cancel, unauthorized access & SSE tested in `orders.payments.test.js`. (`POST /api/orders/:id/reorder` lacks backend test.) |
| MOD-010 | Payment Security (COD/Webhook) | **IMPLEMENTED AND VERIFIED** | `payments.routes.js`, `paymentProvider.js` — unconfigured online rejection, HMAC webhook, amount mismatch, cancel & retry tested in `orders.payments.test.js`. |
| MOD-011 | Live Payment Gateway | **BLOCKED BY EXTERNAL CONFIGURATION** | `PAYMENT_PROVIDER=unconfigured` in `.env`. Razorpay REST API is coded in `paymentProvider.js:63–200`, but untested against real sandbox; **Stripe `stripe-signature` format (`t=...,v1=...`) is incompatible with `verifyHmacSignature`**, and `razorpay_flutter` is commented out in `pubspec.yaml`. |
| MOD-012 | Refund Management | **PARTIALLY IMPLEMENTED** | `payments.routes.js:275–341`, `admin.routes.js:466–477`. **Issues:** Razorpay API failure silently returns `pending` with no error detail (`paymentProvider.js:202–205`); `COD` refund marks `processed` instantly without verifying cash reconciliation; `partially_refunded` doesn't proportionally adjust earnings. |
| MOD-013 | Finance & Accounting | **PARTIALLY IMPLEMENTED** | `admin.routes.js:563–662`, `adminFinance.js`. Overview KPIs & formula-safe CSV export exist (`GET /api/admin/finance/overview` lacks direct test). No double-entry journal/ledger, GST invoice generator, or payment-gateway reconciliation job. |
| MOD-014 | Commission & Settlement | **PARTIALLY IMPLEMENTED** | **CRITICAL BUG:** `POST /api/admin/finance/settlements/:type/:id/settle` (`admin.routes.js:631`) updates `payout_reference`, **which does NOT exist** in `001_initial_postgres.sql`, `001_initial_sqlite.sql`, or live `backend/data/zabeat.sqlite` -> HTTP 500! Also no automated bank payout integration (RazorpayX / Cashfree Payouts). |
| MOD-015 | Delivery Onboarding | **IMPLEMENTED AND VERIFIED** | `delivery.routes.js:24–66`, `admin.routes.js:307–365` — tested in `delivery.otp.test.js`. |
| MOD-016 | Delivery Tracking & OTP | **IMPLEMENTED AND VERIFIED** | `delivery.routes.js:69–371` — accept, GPS, OTP-verified delivery & earnings tested in `delivery.otp.test.js`. *(Minor copy-paste error message bugs on lines 228 & 293.)* |
| MOD-017 | Live Maps & Geolocation | **BLOCKED BY EXTERNAL CONFIGURATION** | `mapsProvider.js` always uses Haversine (no Google/Mapbox HTTP calls even if `MAPS_API_KEY` is set); `google_maps_flutter` & `geolocator` are commented out in `customer_app/pubspec.yaml`. |
| MOD-018 | In-App Notifications | **IMPLEMENTED BUT NOT VERIFIED** | `notificationService.js`, `customers.routes.js:109–131`, `admin.routes.js:734–756` — DB persistence works; read/read-all & Flutter notification screen lack backend automated tests. |
| MOD-019 | External Push / SMS / Email | **MISSING** | `pushNotificationProvider.js` & `smsOtpProvider.js` do **not** implement actual HTTP calls to FCM v1 / Twilio / MSG91 even when credentials are set; no email provider (SES/SMTP/Resend) exists at all. |
| MOD-020 | Coupons & Promotions | **PARTIALLY IMPLEMENTED** | `cart.routes.js:8–42`, `admin.routes.js:667–706`. **Issue:** `evaluateCoupon` runs *before* `db.transaction` (`orders.routes.js:275`), creating a race condition on `usage_limit_total` / `usage_limit_per_user`. Also no full coupon edit/delete endpoint. |
| MOD-021 | Loyalty & Referrals | **MISSING** | Referenced in PDF (pp. 1, 4, 27), zero tables/routes/UI exist. |
| MOD-022 | Reviews & Ratings | **IMPLEMENTED AND VERIFIED** | `orders.routes.js:569–610`, `admin.routes.js:761–781` — tested in `delivery.otp.test.js`. |
| MOD-023 | Support & Disputes | **PARTIALLY IMPLEMENTED** | `support.routes.js:63–87`, `admin.routes.js:783–807`. Missing: file attachments, SLA timers, customer reply thread, formal dispute escalation & automated tests. |
| MOD-024 | Admin Mgmt & RBAC | **PARTIALLY IMPLEMENTED** | `seedSystem.js` defines 5 roles (`customer`, `restaurant_owner`, `delivery_partner`, `admin`, `super_admin`) & 14 permissions. Missing: sub-admin role creation/user-role assignment endpoint, finer-grained roles (`finance_admin`, `support_admin`, `halal_verifier` as requested in Task 9), and backend tests for `/api/admin/roles`. |
| MOD-025 | Analytics & Reporting | **PARTIALLY IMPLEMENTED** | `admin.routes.js:25–62`, `restaurants.routes.js:758–797`. Missing: date-range filters on dashboard/CSV, city-wise/cohort/refund/coupon/delivery SLA reports. |
| MOD-026 | Search & Discovery | **IMPLEMENTED AND VERIFIED** | `restaurants.routes.js:77–343` — tested in `restaurants.halal.test.js` & `zabeat_app_test.dart`. |
| MOD-027 | Local File/Media Upload | **IMPLEMENTED AND VERIFIED** | `uploads.routes.js`, `storageProvider.js` — magic-bytes, traversal, private ACL tested in `security.test.js`. |
| MOD-028 | Cloud Object Storage (S3/R2) | **MISSING** | `storageProvider.js` always writes to local disk even when `STORAGE_PROVIDER=s3` and `S3_*` env vars are populated! |
| MOD-029 | Security & Fraud | **PARTIALLY IMPLEMENTED** | See [SECURITY_AUDIT_REPORT.md](./SECURITY_AUDIT_REPORT.md) for all findings (including `X-Forwarded-For` trust, `rejectUnauthorized: false`, plaintext Flutter tokens, debug signing, no fraud/velocity rules). |
| MOD-030 | Audit Logging | **PARTIALLY IMPLEMENTED** | `auditService.js`, `admin_audit_logs` — captures key actions, **but no DB trigger blocks `UPDATE`/`DELETE`**, and login failures/reads of PII aren't logged. |
| MOD-031 | Database Optimization | **PARTIALLY IMPLEMENTED** | See [DATABASE_AUDIT_REPORT.md](./DATABASE_AUDIT_REPORT.md) (`71` PG indexes vs `37` SQLite indexes; N+1 queries). |
| MOD-032 | Monitoring & Observability | **PARTIALLY IMPLEMENTED** | `logger.js` redacts secrets & emits JSON logs; `/api/health` returns 200. Missing: DB ping in `/api/health`, Prometheus/OTel metrics, distributed trace IDs, error tracking (Sentry), alerting. |
| MOD-033 | API Docs & Testing | **PARTIALLY IMPLEMENTED** | `9/9` backend tests pass, `17/17` Flutter tests pass, `16/16` admin JS files pass `node --check`. **43 of 118 routes** lack direct automated backend test hits; no OpenAPI/Swagger spec. |
| MOD-034 | Privacy, Consent & Retention | **MISSING** | No DPDP/GDPR consent record table, DSAR export endpoint, account deletion/anonymization workflow, or retention cleanup job. |
| MOD-035 | Flutter Release Security | **MISSING** | `token_storage.dart` writes plaintext JSON to disk; `build.gradle.kts:36` signs release with debug keys; `flutter analyze` has 15 `info` deprecation notices on `package:flutter/material.dart`. |
| MOD-036 | Admin/Partner Web Portal UX | **PARTIALLY IMPLEMENTED** | Zero `innerHTML` across all 12 views (strong XSS protection), `@media (max-width: 960px)` exists. Missing: single-flight token refresh in Flutter (`api_client.dart`), responsive mobile sidebar drawer, UI edit/delete controls for coupons/banners/categories, and browser E2E tests (Playwright). |
