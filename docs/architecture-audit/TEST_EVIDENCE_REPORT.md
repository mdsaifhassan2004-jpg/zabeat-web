# Zabeat — Test Evidence Report

> **Important:** Only commands actually executed in this repository are reported here. No simulated or invented test results are included.

---

## 1. Automated Backend Suite (Executed Directly During This Audit)

- **Command:** `node --test tests/*.test.js` in `backend/`
- **Exit Code:** `0`
- **Database Dialect Tested:** In-memory SQLite (`node:sqlite`) — **PostgreSQL was NOT exercised by CI/tests**
- **Result:** **9 / 9 passed**, `0` failed, `0` cancelled, `0` skipped, duration **`2259.58ms`**

| Test Name | Duration | Status |
|---|---:|---|
| `admin: dashboard KPIs, customer deactivation revokes tokens, marketing broadcast & settings` | `314.03ms` | PASS |
| `auth: registration, phone/email login, refresh rotation, logout & password reset` | `390.20ms` | PASS |
| `delivery: onboarding, approval, assignment, GPS ping, OTP-verified delivery, earnings & review` | `496.13ms` | PASS |
| `orders & payments: server-side math, idempotency, unconfigured online guard & signed webhook verification` | `358.09ms` | PASS |
| `payments: unconfigured gateway rejects online checkout cleanly instead of faking success` | `176.24ms` | PASS |
| `payments: amount mismatch, failed/cancelled payment, and retry payment flow` | `201.77ms` | PASS |
| `orders: restaurant accept/reject, status transitions, unauthorized access, cancel eligibility & SSE events` | `510.60ms` | PASS |
| `restaurants: halal verification is never auto-claimed and requires admin approval` | `338.53ms` | PASS |
| `security: RBAC isolation, SQLi resilience, upload magic-bytes, private doc ACL & traversal defense` | `278.70ms` | PASS |

## 2. Dependency Vulnerability Audit (Executed Directly During This Audit)

- **Command:** `npm.cmd audit --json` in `backend/`
- **Exit Code:** `0`
- **Result:** **`0` vulnerabilities** (`info: 0`, `low: 0`, `moderate: 0`, `high: 0`, `critical: 0`; `prod: 14`, `dev: 0`, `optional: 1`).

## 3. Live Local SQLite Read-Only Integrity & Schema Probe (Executed During This Audit)

- **`PRAGMA integrity_check`:** `ok` (`39` tables) on backed-up copy in `zabeat special\backend\data\zabeat.sqlite`.
- **Live Column Check (`restaurant_earnings` & `delivery_earnings`):**
  - `restaurant_earnings`: `[id, restaurant_id, order_id, gross_amount, commission_amount, net_amount, payout_status, settled_at, created_at]` — **`payout_reference` MISSING (confirms BUG-001!)**
  - `delivery_earnings`: `[id, delivery_partner_id, order_id, base_payout, distance_bonus, total_payout, payout_status, settled_at, created_at]` — **`payout_reference` MISSING (confirms BUG-001!)**

## 4. Prior Session Verified Results (No Application Code Modified Since Commit `8ac86e2`)

| Check | Command | Recorded Result |
|---|---|---|
| Flutter Widget/Unit Tests | `flutter test` (`customer_app/test/zabeat_app_test.dart`) | **17 / 17 passed**, `0` failed |
| Flutter Static Analysis | `flutter analyze` (`customer_app/`) | Exit `1`: **0 errors, 0 warnings, 15 `info`** (`package:flutter/material.dart` deprecated in Flutter 3.47+) |
| Admin/Partner Web Portal JS Syntax | `node --check` on all 16 files in `admin-panel/src/` | **16 / 16 passed** (`exit 0`) |
| Single-Request API Latency (SQLite in-memory) | `fetch()` on local test server | `/api/health` 200 (`51.81ms` cold), `/api/config/public` 200 (`3.82ms`), `/api/restaurants` 200 (`2.69ms`), `/api/categories` 200 (`2.02ms`), `/api/banners` 200 (`3.07ms`), `/api/coupons` 200 (`1.56ms`) |

## 5. Missing Test Coverage (Not Yet Executed)
- **PostgreSQL 15/16 live integration test suite** (`toPostgresSql`, triggers, RLS, JSON/TIMESTAMPTZ handling).
- **43 / 118 backend API routes** without direct automated path hits (notably `POST /api/admin/finance/settlements/:type/:id/settle`, which is **broken** due to **BUG-001**).
- **Real Razorpay Sandbox / Live Webhook E2E** (keys not configured).
- **Real SMS/OTP, FCM Push, S3/R2 Upload, Google/Mapbox Maps E2E** (adapters incomplete + keys not configured).
- **Load / Stress / Spike / Soak tests** (k6 / JMeter — Part 61).
- **Fault-injection / Chaos & DB Failover drills** (Part 62).
- **Backup Restoration & PITR Drills** (Part 59).
- **Playwright Web Portal E2E** (Desktop, Tablet, Mobile browsers).
- **Physical Android Release Build (`appbundle --release`)** (blocked by debug keystore — `SEC-001`).
