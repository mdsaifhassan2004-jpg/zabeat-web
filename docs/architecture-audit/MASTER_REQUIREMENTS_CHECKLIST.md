# Zabeat — Master Requirements Checklist

> **Source Document:** `c:\Users\chandra\Downloads\Screenshot_20261215-184453.pdf` (137 pages, image-only raster PDF, OCR-extracted and verified across all 137 pages).
> **Critical Scope Finding:** The supplied 137-page PDF covers **Parts 59–63** of the Zabeat Backend Architecture. Earlier chapters cross-referenced inside Parts 59–63 (e.g., Parts 14–17, 20–21, 27, 30, 43, 52, 54–58) are **not included** in the PDF. Section A captures **97 requirements directly from Parts 59–63 (pp. 1–137)**. Section B captures **36 core-platform requirements** from Phase 3 (Modules 1–30, excluding duplicates already tracked in Section A) audited against the live repository.
> **Codebase Snapshot:** Commit `8ac86e2094c889adf9c2289c3cdaed2ecd8dc7dc` (Node.js `>=22.13.0` + `pg`/`node:sqlite` + vanilla JS web portal + Flutter `customer_app`). No application code was modified during this audit.

## Status Legend
- `IMPLEMENTED AND VERIFIED` — Code traced end-to-end AND backed by passing automated/live test evidence.
- `IMPLEMENTED BUT NOT VERIFIED` — Code exists, but lacks automated test coverage or runtime verification.
- `PARTIALLY IMPLEMENTED` — Subset implemented, or contains defect/stub/gap.
- `MISSING` — Not implemented in repository.
- `BLOCKED BY EXTERNAL CONFIGURATION` — Code/schema hook exists or expects credentials/cloud resources not yet configured.
- `NOT APPLICABLE` — Does not apply to current architecture without decision change.
- `NEEDS ARCHITECTURE DECISION` — Architectural mismatch between PDF recommendation and implemented stack/scope.

---

## Section A — Requirements from Supplied 137-Page PDF (Parts 59–63, 97 Requirements)

### Part 59: Backup Management, Disaster Recovery, Business Continuity & Data Restoration (pp. 1–37)

| Req ID | Page(s) | Module / Area | Expected Functionality | Status | Priority |
|---|---|---|---|---|---|
| P59-001 | pp. 4–5, 36 | Backup Architecture | Central backup orchestrator separating primary, secondary & restoration engine | MISSING | HIGH |
| P59-002 | pp. 28–29, 31 | Backup Source Registry | Logical `backup_sources` registry & `/api/v1/backup/sources` API | MISSING | MEDIUM |
| P59-003 | pp. 29, 31–32 | Backup Policy Management | Configurable `backup_policies` (type, frequency, retention, tier) | MISSING | HIGH |
| P59-004 | pp. 11–12, 36 | Automated Backup Scheduling | Hourly/6h/daily/weekly/monthly/event-triggered scheduled backups | MISSING | CRITICAL |
| P59-005 | pp. 8–9, 36 | PostgreSQL Backup Integration | Logical (`pg_dump`) & physical (`pg_basebackup`) automated PostgreSQL backups | BLOCKED BY EXTERNAL CONFIGURATION | CRITICAL |
| P59-006 | pp. 9–10, 36 | Point-in-Time Recovery (PITR) | Continuous WAL archiving + PostgreSQL PITR recovery | BLOCKED BY EXTERNAL CONFIGURATION | CRITICAL |
| P59-007 | pp. 10–11, 36 | Object-Storage Backup Protection | Bucket versioning, replication & separate protected copy for media/docs | BLOCKED BY EXTERNAL CONFIGURATION | HIGH |
| P59-008 | pp. 6–7, 36 | Configuration Backups | Backups of API gateway, feature-flag, service & IaC configs (via Git + snapshots) | PARTIALLY IMPLEMENTED | MEDIUM |
| P59-009 | pp. 12–13, 36 | Backup Retention Management | Configurable retention periods coordinating with privacy/legal hold | MISSING | HIGH |
| P59-010 | pp. 13–14, 36 | Segregated Backup Storage | Logically/operationally separated backup storage, encrypted at rest, TLS transfer | BLOCKED BY EXTERNAL CONFIGURATION | CRITICAL |
| P59-011 | p. 14, 36 | Immutable Backup Protection | Object Lock / immutable retention preventing accidental or malicious deletion | BLOCKED BY EXTERNAL CONFIGURATION | HIGH |
| P59-012 | pp. 14–15, 36 | Cross-Region / Offsite Backup | Geographically independent secondary backup location | BLOCKED BY EXTERNAL CONFIGURATION | HIGH |
| P59-013 | pp. 24–25, 30, 32 | Backup Catalog | Central searchable catalog (`backup_catalog`) without storing keys/creds | MISSING | MEDIUM |
| P59-014 | pp. 23, 31, 35 | Backup Integrity Verification | Automated checksum verification, metadata checks & restore tests | MISSING | HIGH |
| P59-015 | pp. 23–24, 37 | Backup Failure Monitoring | Record failures, notify technical team, retry & escalate repeated failures | MISSING | HIGH |
| P59-016 | pp. 19–20, 37 | Recovery Orchestration | Ordered dependency-aware recovery sequence with authorization gate | MISSING | HIGH |
| P59-017 | pp. 20–21, 30, 32 | Partial & Full Restoration Workflows | Full, DB, table, record, file & config restoration in isolated env first | MISSING | HIGH |
| P59-018 | pp. 21–22, 36 | Financial & Transactional Recovery | Provider payment reconciliation & duplicate prevention during restore | MISSING | CRITICAL |
| P59-019 | p. 22, 37 | Post-Restore Consistency Checks | Domain-specific consistency validation across orders/payments/ledger/delivery | MISSING | HIGH |
| P59-020 | pp. 17–19, 30, 32 | Disaster Recovery Plans | Formal DR plans, modes (backup-restore / pilot-light / warm standby) & registry | PARTIALLY IMPLEMENTED | HIGH |
| P59-021 | pp. 25–26, 37 | Business Continuity Procedures | Degraded operation during discovery, payment, maps, notification outages | PARTIALLY IMPLEMENTED | HIGH |
| P59-022 | pp. 15–17, 28 | RTO & RPO Tracking | Defined targets (5m RPO financial, 1h RTO payments/orders) & actual measurement | MISSING | HIGH |
| P59-023 | pp. 27–28, 31, 35–36 | Recovery Exercise Management | Documented restore, PITR, storage, infra, regional & financial DR drills | MISSING | MEDIUM |
| P59-024 | pp. 33–34, 36 | Restoration Approval Workflows | Separate backup admin vs restoration approver permissions + audit trail | MISSING | HIGH |
| P59-025 | pp. 32–33, 37 | Backup Runbooks & Stack Decision | Documented DR runbooks; PDF proposes Java 21/Spring Boot vs Node.js backend | NEEDS ARCHITECTURE DECISION | MEDIUM |

### Part 60: Platform Deployment Management, CI/CD, Release Engineering & Environment Management (pp. 38–66)

| Req ID | Page(s) | Module / Area | Expected Functionality | Status | Priority |
|---|---|---|---|---|---|
| P60-001 | pp. 41–42, 65 | Source-Code Repository Standards | Git/GitHub hosting, structured layout, branching strategy (`main`, feature, hotfix) | PARTIALLY IMPLEMENTED | MEDIUM |
| P60-002 | pp. 42–43, 64 | Continuous Integration (CI) Engine | Automated checkout, deps, build, unit/integration tests, static & vuln scans | MISSING | CRITICAL |
| P60-003 | pp. 42–43, 65 | Continuous Delivery/Deployment (CD) | Automated staging/prod deployment pipelines (GitHub Actions / CD) | MISSING | CRITICAL |
| P60-004 | pp. 43–44, 64 | Automated Build Management | Standard immutable build artifacts with ID, commit ref, timestamp & test status | MISSING | HIGH |
| P60-005 | pp. 44–45, 64 | Artifact Registry Integration | GHCR / ECR / Artifactory storing versioned immutable artifacts | MISSING | HIGH |
| P60-006 | pp. 45–46, 58 | Environment Registry & Separation | Separate Dev, Testing, Staging, Production DB/API/storage/creds/networks | PARTIALLY IMPLEMENTED | CRITICAL |
| P60-007 | pp. 46–47, 64 | Environment Config & Secrets | Environment templates & secret manager (no hardcoded prod creds) | PARTIALLY IMPLEMENTED | CRITICAL |
| P60-008 | pp. 47, 62 | Deployment Orchestration & Containers | Dockerfiles, compose/ECS/cloud deployment orchestrator | MISSING | HIGH |
| P60-009 | pp. 49–50, 59, 61 | Release Management Registry | `releases` tracking (semver, notes, commit, artifact, owner, status) | MISSING | MEDIUM |
| P60-010 | pp. 50–51, 59, 64 | Deployment Approval Workflows | Risk-based approval gates (payment/schema/infra changes) with history | MISSING | HIGH |
| P60-011 | pp. 51–52, 60, 64 | Database Migration Coordination | Versioned migration tracking, checksum validation & expand-and-contract workflow | PARTIALLY IMPLEMENTED | CRITICAL |
| P60-012 | p. 52, 65 | Application Version Compatibility | API versioning (`/api/v1`), deprecation policy, min mobile app version checks | MISSING | HIGH |
| P60-013 | pp. 52–53, 65 | Mobile App Release Management | Signed AAB/APK release build, version codes, staged Play Store/TestFlight rollout | PARTIALLY IMPLEMENTED | CRITICAL |
| P60-014 | pp. 53–54, 65 | Feature-Release Flag Coordination | Feature flags for progressive activation coordinated with config module | MISSING | MEDIUM |
| P60-015 | p. 54, 65 | Geographic Rollout Support | Bhagalpur pilot -> Bihar -> multi-state rollout via config without separate codebases | PARTIALLY IMPLEMENTED | HIGH |
| P60-016 | p. 48, 64 | Rolling Deployment Support | Gradual zero-downtime instance replacement | MISSING | HIGH |
| P60-017 | p. 48, 65 | Blue-Green Deployment Support | Parallel blue/green environment switching | MISSING | LOW |
| P60-018 | p. 48, 64 | Canary Deployment Support | Progressive 5%/10%/25%/50%/100% traffic shifting | MISSING | LOW |
| P60-019 | pp. 54–55, 60, 64 | Rollback Management | Rollback triggers, artifact revert, DB/app version tracking, incident record | MISSING | CRITICAL |
| P60-020 | pp. 55–56, 60, 64 | Deployment Health Verification | Infra + dependency + safe business-critical post-deploy smoke checks | PARTIALLY IMPLEMENTED | HIGH |
| P60-021 | pp. 56–57, 66 | Deployment Dependency Management | Service/DB/API dependency registry preventing breaking releases | MISSING | MEDIUM |
| P60-022 | p. 57, 66 | Deployment Scheduling | Planned maintenance windows, release freezes, emergency hotfix path | MISSING | LOW |
| P60-023 | pp. 57–58, 66 | Release Analytics & Metrics | Deploy frequency, build/deploy success rate, failed migrations, post-deploy incidents | MISSING | LOW |
| P60-024 | p. 63, 66 | Deployment Audit & Runbooks | Deployment audit logging & complete release runbooks | PARTIALLY IMPLEMENTED | MEDIUM |
| P60-025 | pp. 43, 62 | Stack Decision (Java/Spring vs Node) | PDF prescribes Java 21 / Spring Boot / Flyway / Maven vs actual Node.js ES modules | NEEDS ARCHITECTURE DECISION | HIGH |

### Part 61: Platform Performance Engineering, Capacity Planning, Load/Stress Testing & Scalability (pp. 67–93)

| Req ID | Page(s) | Module / Area | Expected Functionality | Status | Priority |
|---|---|---|---|---|---|
| P61-001 | pp. 68, 87–88, 92 | Performance Test Orchestration | `/internal/performance/tests` + entities for creating/running controlled tests | MISSING | MEDIUM |
| P61-002 | pp. 69–71, 92 | Realistic Workload Profiles | Browsing, ordering, lifecycle, promo, meal-time & multi-city simulation scripts | MISSING | HIGH |
| P61-003 | pp. 72–75, 92 | Load, Stress, Spike & Soak Testing | k6 / JMeter scenarios for normal, peak, promo, spike, soak & recovery tests | MISSING | HIGH |
| P61-004 | pp. 71–72, 75–76, 92 | API Performance Benchmarking | Versioned baseline p50/p90/p95/p99 latency, throughput & error-rate catalogue | PARTIALLY IMPLEMENTED | HIGH |
| P61-005 | pp. 76–78, 92 | Database Performance Analysis | Slow-query/EXPLAIN analysis, composite & FK indexes, pool metrics, growth forecast | PARTIALLY IMPLEMENTED | HIGH |
| P61-006 | p. 78, 92 | Cache Performance Engineering | Redis/cache layer for listings/menus/config + hit/miss/invalidation metrics | MISSING | MEDIUM |
| P61-007 | pp. 78–79, 92 | Queue & Async Processing Capacity | Durable job queue + depth/age/retry/DLQ capacity evaluation | MISSING | HIGH |
| P61-008 | pp. 79–80, 92 | Media & Image Delivery Optimization | Compression, WebP/AVIF, thumbnails, lazy loading, CDN delivery | PARTIALLY IMPLEMENTED | HIGH |
| P61-009 | pp. 80–81, 92 | Horizontal & Vertical Scaling | Stateless backend instances (no in-memory rate-limit/SSE traps) + autoscaling policies | PARTIALLY IMPLEMENTED | HIGH |
| P61-010 | pp. 81–82, 92 | Overload Protection | Request timeouts, retries, circuit breakers, bounded queues, backpressure, load shedding | PARTIALLY IMPLEMENTED | HIGH |
| P61-011 | pp. 82–83, 88, 92 | Capacity Planning & Forecasting | Forecast compute/DB/cache/bandwidth/storage from actual growth inputs | MISSING | MEDIUM |
| P61-012 | pp. 84–85, 92 | Performance Regression Detection | Compare releases against baselines; supply quality gate results to Part 60 CI | MISSING | MEDIUM |
| P61-013 | pp. 85–86, 92 | Cost-Performance Analysis | Cost per order / per 1k requests / storage / bandwidth / idle infra tracking | MISSING | LOW |
| P61-014 | pp. 86–87, 89, 92 | Performance Readiness Reports | Release/expansion readiness decision (`Not Tested` / `Passed` / `Failed`) | MISSING | MEDIUM |
| P61-015 | pp. 83, 92 | Bhagalpur-to-Bihar Expansion Model | Single codebase serving configurable cities/districts/service areas | PARTIALLY IMPLEMENTED | HIGH |
| P61-016 | pp. 85, 90, 92 | Synthetic/Anonymized Test Data & Sandbox | No prod PII in perf tests; sandbox payment flows only | PARTIALLY IMPLEMENTED | HIGH |

### Part 62: Platform Reliability Engineering, High Availability, Fault Tolerance & Resilience (pp. 94–118)

| Req ID | Page(s) | Module / Area | Expected Functionality | Status | Priority |
|---|---|---|---|---|---|
| P62-001 | pp. 96–97, 117 | Service Criticality Classification | Register classifying Critical / Supporting / Infra services & impact | MISSING | MEDIUM |
| P62-002 | pp. 97–98, 117 | Service-Level Objectives (SLOs) | Approved availability targets (99.9%–99.95%) + SLIs | MISSING | HIGH |
| P62-003 | p. 99, 117 | Error-Budget Tracking | Monthly error-budget calculation & burn alerts via observability telemetry | MISSING | MEDIUM |
| P62-004 | pp. 99–100, 117 | High-Availability Architecture | Multi-instance app, DB primary/standby failover, LB & multi-AZ redundancy | MISSING | CRITICAL |
| P62-005 | pp. 100–101, 117 | Fault Detection & Isolation | Failure in notifications/maps/analytics/search does not stop core ordering | PARTIALLY IMPLEMENTED | HIGH |
| P62-006 | p. 101, 117 | Circuit Breaker Architecture | Closed/Open/Half-Open breakers per dependency criticality (payment/SMS/push/maps) | MISSING | HIGH |
| P62-007 | p. 102, 117 | Controlled Retry & Timeout Policies | Outbound timeouts, backoff/jitter, non-retry guard for ambiguous payments | PARTIALLY IMPLEMENTED | HIGH |
| P62-008 | pp. 102–103, 117 | Transaction Reliability & State Guards | Atomic order creation, payment reconciliation, strict state transitions | IMPLEMENTED AND VERIFIED | CRITICAL |
| P62-009 | p. 104, 117 | Idempotency Management | Key uniqueness, expiry, fingerprinting across order/payment/refund/cancel/status | PARTIALLY IMPLEMENTED | CRITICAL |
| P62-010 | pp. 104–105, 117 | Reliable Event Delivery (Outbox / DLQ) | Transactional outbox, consumer dedup, DLQ, ordered processing & replay | MISSING | HIGH |
| P62-011 | pp. 105–106, 117 | Failover Coordinator | Multi-check failure confirmation, target validation, redirection & flap protection | MISSING | HIGH |
| P62-012 | pp. 106–107, 117 | Service Recovery Controller | Restart limits, health revalidation, graceful shutdown & escalation | PARTIALLY IMPLEMENTED | HIGH |
| P62-013 | pp. 107–108, 117 | Graceful Degradation Framework | Defined safe fallbacks for push/maps/search/promo outages; fail-safe on payments | PARTIALLY IMPLEMENTED | HIGH |
| P62-014 | p. 108, 117 | External Dependency Reliability Register | Register of gateway/SMS/push/maps/email/storage with timeouts, retries, fallbacks | MISSING | MEDIUM |
| P62-015 | pp. 109–110, 113–114 | Reliability Incident & Review Registry | SEV-1..SEV-4 classification, root cause, CAPA items, periodic reviews & APIs | MISSING | MEDIUM |
| P62-016 | pp. 111–112, 117 | Fault-Injection & Chaos Testing | Isolated tests for DB/payment/SMS/duplicate event/crash recovery | PARTIALLY IMPLEMENTED | MEDIUM |

### Part 63: Platform Data Governance, Data Quality, Data Lifecycle & Information Integrity (pp. 119–137)

| Req ID | Page(s) | Module / Area | Expected Functionality | Status | Priority |
|---|---|---|---|---|---|
| P63-001 | pp. 121–122, 136 | Data Domains & Ownership Registry | Documented owners for customer/restaurant/menu/pricing/order/payment/delivery/reviews | MISSING | MEDIUM |
| P63-002 | p. 122, 136 | Data Classification Governance | Public / Internal / Confidential / Highly Restricted labels integrated with security | MISSING | HIGH |
| P63-003 | pp. 122–124, 136 | Data Quality Standards & Engine | Accuracy, completeness, consistency, validity, uniqueness & timeliness checks | MISSING | MEDIUM |
| P63-004 | pp. 124–125, 136 | Data Validation Governance | Server-side field/format/enum/range/transition validation rules | PARTIALLY IMPLEMENTED | HIGH |
| P63-005 | pp. 125–126, 136 | Duplicate Data Detection | Exact, normalized text, contact, address & similarity duplicate matching | PARTIALLY IMPLEMENTED | MEDIUM |
| P63-006 | p. 125, 136 | Data Consistency & Authoritative Sources | Single source of truth for prices/orders/payments; no editable duplicates | IMPLEMENTED AND VERIFIED | CRITICAL |
| P63-007 | pp. 126–127, 136 | Data Lifecycle Management | Creation -> validation -> active -> modify -> retain -> archive -> anonymize | MISSING | MEDIUM |
| P63-008 | pp. 127–128, 136 | Data Retention & Archival Governance | Legal/tax retention policies, archival eligibility, legal holds & anonymization | MISSING | HIGH |
| P63-009 | p. 128, 136 | Authorized Data Correction Workflow | Request/validate/approve/execute/record before-after values (no direct financial edits) | MISSING | MEDIUM |
| P63-010 | pp. 128–129, 136 | Data Lineage & Traceability | Origin-to-outcome lineage tracking for restaurant/menu/order/payment flows | MISSING | LOW |
| P63-011 | p. 129, 136 | Central Data Dictionary | Consistent entity/field definitions, types, formats & enums across API/DB/docs | PARTIALLY IMPLEMENTED | MEDIUM |
| P63-012 | p. 130, 136 | Reference Data Governance | Standardized country/state/city/district/cuisine/unit/currency/status tables | PARTIALLY IMPLEMENTED | HIGH |
| P63-013 | pp. 130–131, 137 | Data Quality Reporting | Completeness, accuracy, duplicate, invalid, stale & ownership coverage reports | MISSING | LOW |
| P63-014 | pp. 134, 137 | Reuse Existing DB Architecture | Single PostgreSQL schema without introducing duplicate warehouse/DB | IMPLEMENTED AND VERIFIED | HIGH |
| P63-015 | pp. 134–135, 137 | No Duplicate Security/Audit/Backup | Cross-cutting integration without duplicating Parts 54/56/58/59 responsibilities | IMPLEMENTED AND VERIFIED | MEDIUM |

---

## Section B — Core Platform Modules (Phase 3 Audit, Referenced as Parts 1–58 — Absent from Supplied PDF, 36 Requirements)

| Req ID | Page(s) | Module Name | Expected Functionality | Status | Priority |
|---|---|---|---|---|---|
| MOD-001 | N/A (ref. Parts 1–58) | 1. Auth & Identity | Registration (phone compulsory), email/phone login, scrypt hashing, JWT+refresh rotation, logout | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-002 | N/A (ref. Parts 1–58) | 1. Auth & Identity | OTP-verified login, phone/email verify, password forgot/reset & password change (live SMS delivery) | BLOCKED BY EXTERNAL CONFIGURATION | HIGH |
| MOD-003 | N/A (ref. Parts 1–58) | 1. Auth & Identity | Brute-force account lockout + resetting `email_verified_at`/`phone_verified_at` on contact edit | MISSING | HIGH |
| MOD-004 | N/A (ref. Parts 1–58) | 2. Customer Management | Profile view/edit, saved addresses CRUD + default + Indian states dropdown, recently ordered | IMPLEMENTED BUT NOT VERIFIED | HIGH |
| MOD-005 | N/A (ref. Parts 1–58) | 3. Restaurant Onboarding | Restaurant registration, doc upload (private ACL), admin approval/reject/suspend | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-006 | N/A (ref. Parts 1–58) | 3. Halal Verification | Explicit admin-only Halal verification workflow (`pending_review` -> `verified`/`rejected`/`expired`) | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-007 | N/A (ref. Parts 1–58) | 4. Restaurant & Menu Mgmt | Categories, food items, customizations, availability toggle, promotions, restaurant dashboard/orders | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-008 | N/A (ref. Parts 1–58) | 5. Cart & Checkout | Persistent cart, single-restaurant guard, customizations, server-computed totals/tax/delivery/coupon | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-009 | N/A (ref. Parts 1–58) | 6. Order Management | Order creation, status state machine, role guards, history, cancel eligibility, SSE live stream, reorder | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-010 | N/A (ref. Parts 1–58) | 7. Payment Gateway | COD flow + unconfigured online guard + signed webhook HMAC + amount mismatch + retry/cancel | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-011 | N/A (ref. Parts 1–58) | 7. Payment Gateway | Live Razorpay/Stripe gateway activation, keys, SDK checkout in Flutter & Stripe sig format support | BLOCKED BY EXTERNAL CONFIGURATION | CRITICAL |
| MOD-012 | N/A (ref. Parts 1–58) | 8. Refund Management | Partial/full refund workflow via admin RBAC, earnings reversal, audit log, webhook status update | PARTIALLY IMPLEMENTED | HIGH |
| MOD-013 | N/A (ref. Parts 1–58) | 9. Finance & Accounting | Finance overview KPIs, CSV export (formula-safe), transactions filter/search; no double-entry GL | PARTIALLY IMPLEMENTED | HIGH |
| MOD-014 | N/A (ref. Parts 1–58) | 10. Commission & Settlement | Commission override (global/restaurant) works; **`settle` endpoint crashes (missing `payout_reference` col!)** | PARTIALLY IMPLEMENTED | CRITICAL |
| MOD-015 | N/A (ref. Parts 1–58) | 11. Delivery Onboarding | Partner onboarding (vehicle, license, docs, masked payout), admin approve/reject/suspend | IMPLEMENTED AND VERIFIED | HIGH |
| MOD-016 | N/A (ref. Parts 1–58) | 12. Delivery Assignment/Track | Accept/reject, 5-min offer expiry, pickup, GPS pings, OTP-verified delivery, earnings ledger | IMPLEMENTED AND VERIFIED | CRITICAL |
| MOD-017 | N/A (ref. Parts 1–58) | 12. Delivery Maps/UI | Live map rendering, route polylines, GPS background permission & `geolocator` in Flutter | BLOCKED BY EXTERNAL CONFIGURATION | MEDIUM |
| MOD-018 | N/A (ref. Parts 1–58) | 13. Notifications & Messaging | In-app DB notifications, read/read-all, admin broadcast | IMPLEMENTED BUT NOT VERIFIED | MEDIUM |
| MOD-019 | N/A (ref. Parts 1–58) | 13. Notifications & Messaging | Real FCM HTTP v1 push dispatch, Twilio/MSG91 HTTP calls & transactional email sender | MISSING | HIGH |
| MOD-020 | N/A (ref. Parts 1–58) | 14. Coupons & Promotions | Coupon create/toggle, server validation (dates, min order, per-user/total limit), race-free atomic redemption | PARTIALLY IMPLEMENTED | HIGH |
| MOD-021 | N/A (ref. Parts 1–58) | 15. Loyalty & Referrals | Points ledger, referral codes, redemption rules, tiers (referenced in PDF p.1/p.4/p.27) | MISSING | LOW |
| MOD-022 | N/A (ref. Parts 1–58) | 16. Reviews & Ratings | Post-delivery restaurant & delivery ratings, aggregate recalculation, admin moderation | IMPLEMENTED AND VERIFIED | MEDIUM |
| MOD-023 | N/A (ref. Parts 1–58) | 17. Support & Disputes | Customer ticket creation/listing, admin ticket triage/response; no dispute/attachment workflow | PARTIALLY IMPLEMENTED | MEDIUM |
| MOD-024 | N/A (ref. Parts 1–58) | 18. Admin Mgmt & RBAC | 5 roles, 14 permissions, permission middleware, role matrix editor, settings; no user-role assignment API | PARTIALLY IMPLEMENTED | HIGH |
| MOD-025 | N/A (ref. Parts 1–58) | 19. Analytics & Reporting | Admin dashboard KPIs, 14-day revenue chart, restaurant reports; no scheduled/cohort/city reports | PARTIALLY IMPLEMENTED | MEDIUM |
| MOD-026 | N/A (ref. Parts 1–58) | 20. Search & Discovery | Restaurant/item/cuisine/city/rating/price/halal/openNow search & sort, popular dishes, banners | IMPLEMENTED AND VERIFIED | HIGH |
| MOD-027 | N/A (ref. Parts 1–58) | 21. File & Media Storage | Local storage with MIME + magic-bytes check, UUID keys, path traversal guard, private doc ACL | IMPLEMENTED AND VERIFIED | HIGH |
| MOD-028 | N/A (ref. Parts 1–58) | 21. Cloud Object Storage | Real S3 / Cloudflare R2 SDK adapter (currently falls back to local disk even if `STORAGE_PROVIDER=s3`!) | MISSING | HIGH |
| MOD-029 | N/A (ref. Parts 1–58) | 22. Security & Fraud | Scrypt, JWT HS256, CSP/HSTS, CSRF/CORS, rate limit, CSV neutralization; gaps: `X-Forwarded-For` trust, `rejectUnauthorized: false`, plaintext Flutter tokens, debug signing | PARTIALLY IMPLEMENTED | CRITICAL |
| MOD-030 | N/A (ref. Parts 1–58) | 23. Audit Logging | `admin_audit_logs` captures sensitive actions + paginated read; missing DB immutability trigger (append-only) | PARTIALLY IMPLEMENTED | HIGH |
| MOD-031 | N/A (ref. Parts 1–58) | 24. Database Optimization | 39 tables, 69 FKs, 90 CHECKs, 39/39 PG RLS, 71 PG indexes; SQLite has only 37 indexes (34 FK indexes missing) | PARTIALLY IMPLEMENTED | MEDIUM |
| MOD-032 | N/A (ref. Parts 1–58) | 27. Monitoring & Observability | Structured JSON logger (redaction) + `/api/health`; missing metrics/Prometheus, tracing, alerting, DB health ping | PARTIALLY IMPLEMENTED | HIGH |
| MOD-033 | N/A (ref. Parts 1–58) | 29. API Docs & Testing | `API_DOCUMENTATION.md` + 9 backend integration tests + 17 Flutter tests; missing OpenAPI/Swagger, 43/118 routes untested | PARTIALLY IMPLEMENTED | HIGH |
| MOD-034 | N/A (ref. Parts 1–58) | 30. Privacy, Consent & Retention | DPDP/GDPR consent log, data export (DSAR), account deletion/anonymization, retention jobs | MISSING | HIGH |
| MOD-035 | N/A (ref. Parts 1–58) | Mobile Security (Flutter) | Android release keystore signing (`key.properties`) & `flutter_secure_storage` encrypted token storage | MISSING | CRITICAL |
| MOD-036 | N/A (ref. Parts 1–58) | Admin Web Portal UX | All 12 views XSS-safe (`innerHTML=0`), responsive `@media (max-width:960px)`, 16/16 syntax OK; no tablet/mobile nav drawer | PARTIALLY IMPLEMENTED | MEDIUM |

---

## Summary Tally (Exact Count)

| Status | Section A (PDF Parts 59–63) | Section B (Modules MOD-001..036) | Total | % of 133 |
|---|---:|---:|---:|---:|
| IMPLEMENTED AND VERIFIED | 4 | 12 | **16** | 12.0% |
| IMPLEMENTED BUT NOT VERIFIED | 0 | 2 | **2** | 1.5% |
| PARTIALLY IMPLEMENTED | 28 | 13 | **41** | 30.8% |
| MISSING | 57 | 6 | **63** | 47.4% |
| BLOCKED BY EXTERNAL CONFIGURATION | 6 | 3 | **9** | 6.8% |
| NOT APPLICABLE | 0 | 0 | **0** | 0.0% |
| NEEDS ARCHITECTURE DECISION | 2 | 0 | **2** | 1.5% |
| **TOTAL** | **97** | **36** | **133** | **100.0%** |
