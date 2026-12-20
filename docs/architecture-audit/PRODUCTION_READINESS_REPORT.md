# Zabeat — Production Readiness Report

> **Verdict: C. Not Ready for Live Production** *(for the full enterprise architecture described in Parts 59–63 and live payment traffic)* / **B. Staging-Ready After Fixing BUG-001..BUG-004 & Configuring External Providers** *(for initial Bhagalpur COD/Razorpay pilot)*.

---

## 1. Exact Requirements Accounting (Total: 133)

| Metric | PDF Parts 59–63 | Core Modules (MOD-001..036) | Total | % |
|---|---:|---:|---:|---:|
| **Total Architecture Requirements** | 97 | 36 | **133** | 100.0% |
| **IMPLEMENTED AND VERIFIED** | 4 | 12 | **16** | 12.0% |
| **IMPLEMENTED BUT NOT VERIFIED** | 0 | 2 | **2** | 1.5% |
| **PARTIALLY IMPLEMENTED** | 28 | 13 | **41** | 30.8% |
| **MISSING** | 57 | 6 | **63** | 47.4% |
| **BLOCKED BY EXTERNAL CONFIGURATION** | 6 | 3 | **9** | 6.8% |
| **NOT APPLICABLE** | 0 | 0 | **0** | 0.0% |
| **NEEDS ARCHITECTURE DECISION** | 2 | 0 | **2** | 1.5% |

*(Note: Supplied 137-page PDF covers **Parts 59–63** only; Parts 1–58 were not provided in the file.)*

---

## 2. Hard Production Blockers (Must Fix Before First Real Customer Order)

1. **BUG-001 (CRITICAL — Live Crash):** `POST /api/admin/finance/settlements/:type/:id/settle` updates missing column `payout_reference` on `restaurant_earnings` and `delivery_earnings` — crashes with HTTP 500 on both SQLite & PostgreSQL!
2. **SEC-001 (HIGH — Android Release Signing):** `customer_app/android/app/build.gradle.kts:36` signs release builds with debug keys (`signingConfig = signingConfigs.getByName("debug")`).
3. **SEC-002 (HIGH — Plaintext Mobile Tokens):** `customer_app/lib/src/services/token_storage.dart` saves JWTs in plaintext JSON instead of `flutter_secure_storage` (Android Keystore / iOS Keychain).
4. **SEC-003 (HIGH — Verified Contact Spoofing):** `PATCH /api/auth/me` does not clear `email_verified_at` / `phone_verified_at` when email/phone changes.
5. **SEC-004 (HIGH — Rate-Limit Bypass):** `getClientIp()` trusts `X-Forwarded-For` unconditionally; no per-account failed-login lockout.
6. **Production Environment & Database (`backend/.env`):** Still running `NODE_ENV=development`, empty `JWT_SECRET`, `DB_CLIENT=sqlite` (must run `DB_CLIENT=postgres`, strong 48+ char `JWT_SECRET`, `OTP_ENCRYPTION_KEY`, exact HTTPS `CORS_ALLOWED_ORIGINS`, TLS CA verification `rejectUnauthorized: true`).
7. **External Adapters Missing Real Code (Not Just Env Keys!):**
   - `smsOtpProvider.js` — Twilio/MSG91 HTTP calls **not implemented yet**
   - `pushNotificationProvider.js` — FCM HTTP v1 calls **not implemented yet**
   - `storageProvider.js` — S3 / Cloudflare R2 SDK upload/read **not implemented yet** (always writes local disk!)
   - `mapsProvider.js` — Google/Mapbox HTTP calls **not implemented yet** (always Haversine!)
   - `paymentProvider.js` — Razorpay REST implemented (**untested vs real sandbox**); Stripe signature parser missing; `razorpay_flutter` commented out in `pubspec.yaml`
8. **Zero Automated Backups & Zero CI/CD:** No `.github/workflows/`, no `Dockerfile`, no automated PostgreSQL `pg_dump` / PITR / restore drill configured, and **0 backend automated tests run on PostgreSQL** (all 9 run on SQLite).

---

## 3. What IS Strong & Pilot-Ready Today
- Clean Node.js ES-module backend (`pg@8.23.1` only runtime dependency — **0 npm vulnerabilities**).
- Strong security foundations: `scryptSync` (N=16384), HS256 JWT + rotated SHA-256 refresh tokens, parameterized SQL, 39/39 PG tables with RLS enabled & `anon`/`authenticated` revoked, magic-byte upload checks, private doc ACL, Halal non-self-claim enforcement, AES-256-GCM delivery OTP handoff, CSV formula neutralization, secret-redacting JSON logger, strict CSP & `innerHTML=0` across all 12 web portal views.
- Core customer -> restaurant -> delivery -> admin workflows pass **9/9 backend test suites** (`2.26s`) and **17/17 Flutter tests**.

---

## 4. Go-Live Readiness Gates
Do **not** open Zabeat to live public orders until:
- [ ] BUG-001..BUG-007 & SEC-001..SEC-005 are fixed and verified by automated tests.
- [ ] Full backend test suite passes against **PostgreSQL 15/16** in CI.
- [ ] Live `PAYMENT_PROVIDER` (Razorpay test -> live), `SMS_PROVIDER`, `STORAGE_PROVIDER` (S3/R2), and `PUSH_PROVIDER` (FCM) HTTP adapters are implemented & sandbox-verified.
- [ ] Production host runs behind HTTPS reverse proxy with `TRUST_PROXY=true`, `NODE_ENV=production`, secret manager, DB `SELECT 1` readiness probe, automated daily encrypted PG backups + tested restore drill, and basic uptime/error alerting.
- [ ] Signed Android App Bundle (`flutter build appbundle --release --dart-define=API_BASE_URL=https://api.yourdomain.com`) passes device testing on real Android hardware.
