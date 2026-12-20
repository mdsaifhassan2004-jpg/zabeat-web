# Zabeat — Missing Features & Defects List

> Consolidated list of every **CRITICAL BUG**, **MISSING feature (63)**, **PARTIALLY IMPLEMENTED gap (41)**, **BLOCKED external integration (9)**, and **NEEDS ARCHITECTURE DECISION item (2)** identified against the 137-page PDF (Parts 59–63) and actual codebase.

---

## 0. Active Bugs Found in Existing Code (Fix Before Next Release)

| Bug ID | Severity | Location | Exact Issue | Fix Required |
|---|---|---|---|---|
| **BUG-001** | **CRITICAL** | `backend/src/modules/admin/admin.routes.js:631`, `001_initial_postgres.sql:641–665`, `001_initial_sqlite.sql:653–680`, live `backend/data/zabeat.sqlite` | `POST /api/admin/finance/settlements/:type/:id/settle` executes `UPDATE ... SET payout_reference = ?`, **but `payout_reference` does not exist** on `restaurant_earnings` or `delivery_earnings`. Calling "Mark Settled" in `adminFinance.js` crashes with HTTP 500! | Add migration `002_earnings_payout_reference_{sqlite,postgres}.sql` adding `payout_reference TEXT`, plus an automated test covering settlement. |
| **BUG-002** | **HIGH** | `backend/src/modules/auth/auth.routes.js:453–470` | `PATCH /api/auth/me` allows updating `email` or `phone` **without clearing `email_verified_at` / `phone_verified_at`**, leaving a newly substituted unverified email/phone flagged as verified. | Clear `email_verified_at = NULL` when email changes and `phone_verified_at = NULL` when phone changes. |
| **BUG-003** | **MEDIUM** | `backend/src/modules/orders/orders.routes.js:275,350–355` | `evaluateCoupon()` executes **outside** `db.transaction(...)`; concurrent checkout requests can bypass `usage_limit_total` and `usage_limit_per_user`. | Re-check coupon count inside the transaction and update with `WHERE id = ? AND (usage_limit_total IS NULL OR used_count < usage_limit_total)`. |
| **BUG-004** | **MEDIUM** | `customer_app/lib/src/services/api_client.dart:107–122` | `_tryRefresh()` lacks a single-flight lock (`refreshInFlight` exists in `admin-panel/src/api.js` but not Flutter). Simultaneous 401 responses rotate the refresh token twice, causing the second request to fail and log the user out! | Add a shared `Future<bool>? _refreshInFlight;` guard in `ApiClient`. |
| **BUG-005** | **MEDIUM** | `backend/src/providers/paymentProvider.js:114–117` | `verifyWebhookSignature()` checks raw hex HMAC-SHA256 only. Works for `sandbox_hmac` & Razorpay, **incompatible with Stripe's `t=...,v1=...` header format** despite `payments.routes.js:165` reading `stripe-signature`. | Implement provider-specific verifier branch (or remove `stripe-signature` claim until Stripe adapter is implemented). |
| **BUG-006** | **MEDIUM** | `backend/src/providers/paymentProvider.js:202–205` | If Razorpay Refund API fails (non-2xx) or network errors occur, `createRefund()` silently returns `{ status: 'pending', providerRefundId: null }` with no error message/audit detail. | Log/return explicit failure error or throw `serviceUnavailable` so admins see why a refund failed. |
| **BUG-007** | **MEDIUM** | `backend/src/modules/orders/orders.routes.js:376,384` | Post-commit `notifyUser()` calls are `await`ed without `try/catch`; a DB/push exception after the order transaction commits would return HTTP 500 for an already-created order (conflicting with P62-005). | Wrap post-commit `notifyUser` calls in non-fatal `try/catch` + logger warning. |
| **BUG-008** | **LOW** | `backend/src/modules/delivery/delivery.routes.js:228,293` | Copy-paste error message: `pickup` and `complete` routes return `"Location updates are only permitted during an active delivery"` instead of pickup/completion wording. | Fix error messages on lines 228 and 293. |
| **BUG-009** | **LOW** | `backend/src/modules/admin/admin.routes.js:556` | `PATCH /api/admin/food-items/:id` logs raw `ctx.body` into `admin_audit_logs.metadata_json` instead of allow-listed validated fields. | Persist only validated updated fields (`isAvailable`, `halalStatus`, `halalNotes`, `isPopular`). |
| **BUG-010** | **LOW** | `backend/src/modules/support/support.routes.js:8` | `GET /api/health` returns static `200 ok` without executing a DB connectivity query (`SELECT 1`). | Add DB `SELECT 1` readiness probe (return `503` if DB unreachable). |

---

## 1. Missing Features (`MISSING` — 63 Items)

### A. Backup, DR & Business Continuity (Part 59 — 15 Missing)
- `P59-001` Central backup orchestrator separating primary/secondary/restore engine
- `P59-002` Backup source registry & APIs
- `P59-003` Backup policy management
- `P59-004` Automated scheduled backups (hourly/6h/daily/weekly/monthly)
- `P59-009` Backup retention policies & legal-hold coordination
- `P59-013` Searchable backup catalog (no keys stored)
- `P59-014` Automated backup integrity/checksum verification
- `P59-015` Backup failure monitoring, retries & alerting
- `P59-016` Dependency-ordered recovery orchestration
- `P59-017` Partial (table/record/file) & full restoration workflows in isolated env
- `P59-018` Financial/payment post-restore reconciliation with gateway
- `P59-019` Automated post-restore consistency verification
- `P59-022` RTO/RPO formal targets & actual measurement tracking
- `P59-023` Regular DR drill / recovery exercise tracking
- `P59-024` Separate backup-admin vs restoration-approval workflow

### B. Deployment, CI/CD & Release Engineering (Part 60 — 16 Missing)
- `P60-002` Automated CI pipeline (`.github/workflows/ci.yml`: tests, analyze, audit, build)
- `P60-003` Automated CD pipeline (staging → approval → production)
- `P60-004` Immutable versioned build artifact generation with commit traceability
- `P60-005` Container/artifact registry (GHCR / ECR)
- `P60-008` `Dockerfile`, container orchestration & deployment manifests
- `P60-009` Release management registry (semver, notes, artifact, owner)
- `P60-010` Risk-based deployment approval gates (schema/payment/infra changes)
- `P60-012` API versioning (`/api/v1`) & min mobile app version enforcement
- `P60-014` Feature-flag management framework
- `P60-016` Rolling deployment automation
- `P60-017` Blue-green deployment support
- `P60-018` Canary traffic shifting
- `P60-019` Automated rollback workflow & rollback records
- `P60-021` Service/DB dependency registry
- `P60-022` Deployment scheduling / maintenance windows / freeze periods
- `P60-023` Release analytics (deploy frequency, success rate, MTTR)

### C. Performance, Capacity & Scalability (Part 61 — 9 Missing)
- `P61-001` Performance test orchestrator & tracking entities
- `P61-002` Realistic workload simulation profiles (meal-time, promo, multi-city)
- `P61-003` k6 / JMeter load, stress, spike & soak test suites
- `P61-006` Redis / caching layer for read-heavy catalog & config
- `P61-007` Durable background job queue & DLQ/lag monitoring
- `P61-011` Capacity planning & forecasting model
- `P61-012` Automated performance regression gate for CI
- `P61-013` Cost-performance tracking (cost per order / 1k req)
- `P61-014` Release/expansion performance readiness report

### D. Reliability, HA & Resilience (Part 62 — 9 Missing)
- `P62-001` Service criticality register
- `P62-002` Formal SLO catalogue & SLI measurement
- `P62-003` Error-budget tracking & burn-rate alerts
- `P62-004` Multi-instance HA architecture (app + DB primary/standby + LB + multi-AZ)
- `P62-006` Circuit breakers for payment, SMS, FCM & maps dependencies
- `P62-010` Transactional outbox + reliable event consumers + DLQ/replay
- `P62-011` Automated failover coordinator
- `P62-014` External dependency reliability register
- `P62-015` SEV-1..SEV-4 reliability incident & postmortem registry

### E. Data Governance & Lifecycle (Part 63 — 8 Missing)
- `P63-001` Data domain ownership register
- `P63-002` Data classification labels (`Public`/`Internal`/`Confidential`/`Highly Restricted`)
- `P63-003` Data quality scoring rules & engine
- `P63-007` Data lifecycle state policies
- `P63-008` Retention, archival & legal-hold execution framework
- `P63-009` Authorized data correction request workflow (before/after audit)
- `P63-010` End-to-end data lineage registry
- `P63-013` Data quality monitoring reports

### F. Core Platform Modules (`MOD-*` — 6 Missing)
- `MOD-003` Account-level brute-force lockout & clearing verified flags on email/phone change
- `MOD-019` Actual HTTP integrations for FCM v1 push, Twilio/MSG91 SMS & transactional email
- `MOD-021` Loyalty points & referral system
- `MOD-028` Actual S3 / Cloudflare R2 object storage adapter (currently local disk only!)
- `MOD-034` Privacy, DPDP/GDPR consent tracking, DSAR data export & account deletion/anonymization
- `MOD-035` Android release keystore signing (`key.properties`) & `flutter_secure_storage` encrypted tokens

---

## 2. Blocked by External Configuration (`9` Items)

1. `P59-005` — Managed PostgreSQL automated backups (`DB_CLIENT=postgres` + `DATABASE_URL` live prod DB)
2. `P59-006` — Continuous WAL archiving & PITR (Supabase Pro / AWS RDS / Cloud SQL)
3. `P59-007` — S3/R2 object versioning & protected media backup bucket
4. `P59-010` — Encrypted segregated backup storage (AWS KMS / cloud-managed AES-256)
5. `P59-011` — Immutable backup protection (S3 Object Lock)
6. `P59-012` — Secondary cross-region offsite backup bucket
7. `MOD-002` — Live SMS/OTP delivery (`SMS_PROVIDER`, `SMS_API_KEY`, DLT templates in India + adapter HTTP code)
8. `MOD-011` — Live Razorpay/Stripe checkout (`PAYMENT_PROVIDER`, `PAYMENT_API_KEY`, `PAYMENT_API_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `razorpay_flutter`)
9. `MOD-017` — Live maps/geocoding (`MAPS_PROVIDER`, `MAPS_API_KEY`, `google_maps_flutter`, `geolocator`)

---

## 3. Architecture Decisions Needed (`2` Items)

1. **`P59-025` & `P60-025` — Backend Stack Mismatch:** The 137-page PDF recommends **Java 21 + Spring Boot + Flyway/Liquibase + Maven/Gradle + Resilience4j + Terraform + AWS ECS/EKS**, while the actual working codebase is a **Node.js `>=22.13.0` ES-module monolith (`pg` + `node:sqlite`)** with **9/9 passing tests** and **118 endpoints**. **Recommendation:** Keep the Node.js monolith (do NOT rewrite into Java) and map Parts 59–63 concepts idiomatically to Node.js + managed PostgreSQL + Docker + GitHub Actions + S3/R2 + Redis (only when scale justifies it).
2. **Missing PDF Parts 1–58:** Provide Parts 1–58 if strict requirement-by-requirement verification against those chapters is required.
