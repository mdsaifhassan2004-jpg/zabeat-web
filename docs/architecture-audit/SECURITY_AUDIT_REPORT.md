# Zabeat — Security Audit Report

> **Audit Scope:** Authorized static & non-destructive security audit of `backend/`, `admin-panel/`, `customer_app/`, database migrations, `.env.example`, Git history (`8ac86e2`), and npm dependency tree. No live third-party systems or production data were tested; no real secret values are included in this report.

---

## Executive Summary

- **Dependency Audit (`npm.cmd audit --json` on `backend/`):** **0 vulnerabilities** (`critical: 0`, `high: 0`, `moderate: 0`, `low: 0`, `prod: 14` dependencies including `pg@8.23.1`).
- **Hardcoded Secrets / Git Hygiene:** **0 real secrets** in tracked source files or commit history (`backend/.env` excluded via `.gitignore`, verified `0` sensitive matches in `origin/main`).
- **XSS Hygiene in Web Portals:** **0 `innerHTML`** occurrences across all 12 views in `admin-panel/src/views/`; all DOM nodes built with `textContent` via `components/ui.js`.
- **Critical/High Findings Open:** **0 Critical security exploits**, **4 High**, **6 Medium**, **4 Low / Informational**.

---

## Findings Matrix

| ID | Severity | Category | Location | Finding | Remediation |
|---|---|---|---|---|---|
| **SEC-001** | **HIGH** | Mobile Signing / Supply Chain | `customer_app/android/app/build.gradle.kts:33–37` | Release build type uses `signingConfigs.getByName("debug")`. Cannot ship safely to Play Store; debug keys are public/predictable. | Generate release upload keystore outside Git; load via `key.properties` (already `.gitignore`d). |
| **SEC-002** | **HIGH** | Mobile Token Storage | `customer_app/lib/src/services/token_storage.dart:15–58` | Access & refresh tokens persisted in plaintext JSON file (`.zabeat_customer_session.json`) on disk (`LOCALAPPDATA` / `HOME`). | Enable `flutter_secure_storage` in `pubspec.yaml` (Android Keystore / iOS Keychain). |
| **SEC-003** | **HIGH** | Broken Auth / Email-Phone Hijack | `backend/src/modules/auth/auth.routes.js:453–470` | `PATCH /api/auth/me` lets users change `email` or `phone` without clearing `email_verified_at` or `phone_verified_at`, so an unverified replacement contact inherits verified status. | Reset `email_verified_at = NULL` on email change and `phone_verified_at = NULL` on phone change; consider requiring OTP re-verification. |
| **SEC-004** | **HIGH** | Brute-Force / Rate-Limit Bypass | `backend/src/utils/http.js:79–85`, `backend/src/modules/auth/auth.routes.js:147–173` | `getClientIp()` trusts `X-Forwarded-For` unconditionally. A direct client can spoof random IPs per request to bypass `authLimiter` (20/min) and `otpLimiter` (5/10m); also no per-account failed-login lockout exists. | Gate `X-Forwarded-For` behind `TRUST_PROXY=true` (and reverse proxy overwriting header); add per-account exponential lockout + Redis-backed limiter when scaled. |
| **SEC-005** | **MEDIUM** | Database TLS Verification | `backend/src/db/connection.js:76–89` | `shouldUseSsl()` returns `{ rejectUnauthorized: false }` for PostgreSQL/Supabase connections, disabling CA certificate verification (MITM risk on untrusted networks). | Supply managed DB CA certificate (`DB_SSL_CA` / `ca`) and enable `rejectUnauthorized: true` in production. |
| **SEC-006** | **MEDIUM** | Production Env / Secret Hygiene | `backend/.env` (local only) | Local `.env` runs `NODE_ENV=development`, `JWT_SECRET` empty (ephemeral random key per restart — fine in dev, fails fast in prod), `DB_CLIENT=sqlite`, `PAYMENT_PROVIDER=unconfigured`, `SMS_PROVIDER=unconfigured`. | In production secret manager set `NODE_ENV=production`, 48+ char CSPRNG `JWT_SECRET`, independent 32-byte `OTP_ENCRYPTION_KEY`, `DB_CLIENT=postgres`, exact HTTPS `CORS_ALLOWED_ORIGINS`. |
| **SEC-007** | **MEDIUM** | Payment Webhook Verification | `backend/src/providers/paymentProvider.js:114–117`, `payments.routes.js:165` | `verifyWebhookSignature` handles raw hex HMAC-SHA256 only. Works for Razorpay/`sandbox_hmac`, **fails for Stripe `stripe-signature` (`t=...,v1=...`)** if Stripe is ever enabled. | Implement provider-specific signature parsing with timestamp replay window (<=5 min). |
| **SEC-008** | **MEDIUM** | Audit Log Immutability | `001_initial_postgres.sql:676–689`, `001_initial_sqlite.sql:692–705` | `admin_audit_logs` has no API delete/update route, **but lacks a PostgreSQL trigger/rule** preventing DB-level `UPDATE`/`DELETE`, and does not log failed admin login attempts or sensitive PII reads. | Add PG `BEFORE UPDATE OR DELETE` trigger raising exception; log `auth.login_failed` (redacted, rate-capped). |
| **SEC-009** | **MEDIUM** | Concurrency / Coupon Abuse | `backend/src/modules/orders/orders.routes.js:275,350–355` | Coupon limit validation runs outside the DB transaction; parallel checkout requests can redeem a single-use coupon multiple times. | Re-validate inside `db.transaction` using conditional `UPDATE ... WHERE usage_limit_total IS NULL OR used_count < usage_limit_total`. |
| **SEC-010** | **MEDIUM** | Web Token Storage (XSS Defense-in-Depth) | `admin-panel/src/api.js:1–19` | Admin/Partner JWTs stored in `localStorage` (protected today by strict CSP `script-src 'self'` + `innerHTML=0`). Moving to `HttpOnly; Secure; SameSite=Strict` cookies further limits XSS blast radius. | Keep CSP strict + plan `HttpOnly` cookie session option for admin portal in hardening phase. |
| **SEC-011** | **LOW** | Content-Security-Policy | `backend/src/middleware/securityHeaders.js:10` | `style-src 'self' 'unsafe-inline'` allows inline styles (minor hardening gap; `script-src 'self'` is strict and good). | Remove `'unsafe-inline'` once inline styles are eliminated. |
| **SEC-012** | **LOW** | Audit Payload Hygiene | `backend/src/modules/admin/admin.routes.js:556` | `PATCH /api/admin/food-items/:id` writes raw `ctx.body` to `admin_audit_logs.metadata_json`. | Log only allow-listed fields. |
| **SEC-013** | **LOW** | CSRF Guard Completeness | `backend/src/middleware/csrf.js:12–15` | Only checks `req.headers.origin` (not `referer` fallback) when cookie auth is present. Low risk today because app uses Bearer headers exclusively, not cookies. | Also check `Referer` origin if cookies are ever introduced. |
| **SEC-014** | **INFO** | Flutter Analysis Deprecation | `customer_app/` (`15` files) | `flutter analyze` exits `1` due to 15 `info` notices (`package:flutter/material.dart` deprecated in Flutter 3.47+ in favor of `package:material_ui/material_ui.dart`). Zero errors/warnings. | Migrate imports or track SDK compatibility when upgrading Flutter packages. |

---

## Verified Security Controls (Confirmed in Actual Source Code)

| Control | Evidence |
|---|---|
| **Password Hashing** | `crypto.scryptSync` (`N=16384`, `r=8`, `p=1`, 16-byte salt, 64-byte hash) verified with `crypto.timingSafeEqual` (`crypto.js:21–39`). |
| **JWT Verification** | HS256 enforced, `typ === 'JWT'`, payload `typ === 'access'`, `iss` checked, `exp` checked, timing-safe signature comparison (`crypto.js:49–87`, `auth.js:58–68`). |
| **Refresh Token Security** | 48-byte CSPRNG opaque token, stored only as SHA-256 hash, rotated on `/api/auth/refresh`, revoked on logout, password reset/change, and user deactivation (`auth.routes.js:31–53,312,369,384–416`). |
| **Privilege Escalation Prevention** | `SELF_REGISTER_ROLES` allows only `customer`, `restaurant_owner`, `delivery_partner` (`auth.routes.js:25–29,97`). Verified in `auth.test.js`. |
| **RBAC & Object-Level Auth** | `requireRoles`, `requirePermission`, plus explicit owner/customer/driver checks on orders, SSE, restaurants, items, payments & private docs. Verified in `security.test.js` & `orders.payments.test.js`. |
| **SQL Injection Protection** | Parameterized `?` (SQLite) / `$1..$n` (PG) queries across all routes (`connection.js:24–74`). Verified in `security.test.js`. |
| **Upload Security** | Allow-listed MIME (`PNG`/`JPEG`/`WEBP`/`PDF`), magic-byte inspection, 5 MB limit, UUID filenames, `path.resolve` traversal guard, `0o600` file mode, private doc ACL (`storageProvider.js`, `uploads.routes.js`). Verified in `security.test.js`. |
| **Halal Verification Integrity** | Restaurant owners blocked from setting `halalStatus: 'verified'` or `approvalStatus` (`restaurants.routes.js:411,582,642`). Verified in `restaurants.halal.test.js`. |
| **Delivery OTP Protection** | 6-digit CSPRNG OTP, SHA-256 hashed for verification, AES-256-GCM encrypted handoff to owning customer only, max-attempt lockout (`orders.routes.js:30–47,189–195`, `delivery.routes.js:285–324`). Verified in `delivery.otp.test.js`. |
| **CSV Formula Injection Defense** | `sanitizeCsvCell()` prefixes `= + - @ \t \r` with `'` (`validator.js:115–119`). |
| **Log Secret Redaction** | `logger.js:1–32` redacts `password`, `token`, `otp`, `code`, `secret`, `api_key`, `webhook_secret`, `card_number`, `cvv`, `authorization`. |
| **Supabase Data API Lockdown** | All 39 PostgreSQL tables have `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL ... FROM anon, authenticated` (`001_initial_postgres.sql:726–781`). |
| **Security Headers** | `nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`, `COOP: same-origin`, `X-DNS-Prefetch-Control: off`, CSP, and HSTS when `NODE_ENV=production` (`securityHeaders.js`). |
| **Git Secrets Hygiene** | `backend/.env` untracked; 0 secret matches in `origin/main` (`8ac86e2`). |
