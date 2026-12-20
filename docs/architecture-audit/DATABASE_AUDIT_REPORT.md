# Zabeat — Database Audit Report

> **Audited Schemas:**
> - `backend/src/db/migrations/001_initial_postgres.sql` (781 lines)
> - `backend/src/db/migrations/001_initial_sqlite.sql` (705 lines)
> - Live local SQLite DB (read-only inspection): `backend/data/zabeat.sqlite` (`PRAGMA integrity_check = ok`, `39` tables)
> - Connection/Migration layer: `backend/src/db/connection.js`, `backend/src/db/migrate.js`, `backend/src/db/seedSystem.js`

---

## 1. Schema Inventory & Parity Metrics

| Metric | PostgreSQL (`001_initial_postgres.sql`) | SQLite (`001_initial_sqlite.sql`) | Parity |
|---|---:|---:|---|
| Tables (`CREATE TABLE`) | **39** | **39** | Matched (exact same 39 table names) |
| Explicit Indexes (`CREATE INDEX`) | **71** | **37** | **Gap:** SQLite lacks 34 FK indexes |
| `UNIQUE` Constraints | **20** | **20** | Matched |
| Foreign Keys (`REFERENCES`) | **69** | **69** | Matched |
| `CHECK` Constraints | **90** | **90** | Matched |
| `updated_at` Triggers (`BEFORE UPDATE`) | **15** | **0** (app-updated) | PG covers 15 tables |
| RLS Enabled + `anon/authenticated` Revoked | **39 / 39** | N/A | Full Supabase Data API lockdown |

**39 Tables:** `schema_migrations`, `roles`, `permissions`, `role_permissions`, `users`, `refresh_tokens`, `otp_codes`, `customer_profiles`, `addresses`, `uploaded_files`, `restaurants`, `restaurant_documents`, `restaurant_verifications`, `restaurant_promotions`, `food_categories`, `food_items`, `food_customizations`, `carts`, `cart_items`, `coupons`, `promotional_banners`, `delivery_partners`, `orders`, `order_items`, `order_status_history`, `coupon_redemptions`, `payments`, `refunds`, `delivery_assignments`, `delivery_otp_handoffs`, `delivery_locations`, `reviews`, `notifications`, `support_tickets`, `platform_commissions`, `restaurant_earnings`, `delivery_earnings`, `platform_settings`, `admin_audit_logs`.

---

## 2. Critical & Medium Database Findings

| ID | Severity | Finding | Evidence | Fix |
|---|---|---|---|---|
| **DB-001** | **CRITICAL** | **Missing `payout_reference` column** on both `restaurant_earnings` and `delivery_earnings` in PG migration, SQLite migration, **and live `backend/data/zabeat.sqlite`**. | `admin.routes.js:631` executes `UPDATE ${table} SET payout_status = 'settled', payout_reference = ?, settled_at = ? WHERE id = ?`, which fails with SQL column-not-found (HTTP 500). | Create `002_earnings_payout_reference_postgres.sql` and `002_earnings_payout_reference_sqlite.sql` (`ALTER TABLE ... ADD COLUMN payout_reference TEXT;`). |
| **DB-002** | **MEDIUM** | **SQLite SSL / PG TLS verification:** `connection.js:77,86` sets `{ rejectUnauthorized: false }` when `DB_SSL=true` or Supabase URL is detected. | `backend/src/db/connection.js:76–89` | Pass provider CA bundle via `DB_SSL_CA` and enforce `rejectUnauthorized: true` in production. |
| **DB-003** | **MEDIUM** | **Missing PostgreSQL query execution test:** All 9 automated backend tests run on **in-memory SQLite**, NOT PostgreSQL (`pg`). SQL dialect translation (`toPostgresSql`), `substr(CAST(created_at AS TEXT), 1, 10)`, and `(fc.restaurant_id IS NOT NULL)` sort ordering are untested against live PostgreSQL in CI. | `backend/tests/helpers.js` | Add Postgres CI job (`services: postgres:16`) running migrations + full test suite on `DB_CLIENT=postgres`. |
| **DB-004** | **MEDIUM** | **N+1 Query Patterns** affecting list endpoints at scale (Part 61.11): `GET /api/orders` queries `order_items` per order; `GET /api/partner/restaurants/:id/orders` queries `order_items` per order; `buildCartSummary` queries `food_customizations` per selected option ID. | `orders.routes.js:426`, `restaurants.routes.js:724`, `cart.routes.js:68` | Batch-load via `WHERE order_id IN (...)` / JOINs. |
| **DB-005** | **MEDIUM** | **Missing Immutability Trigger on `admin_audit_logs`** in PostgreSQL. Only protected by lack of HTTP DELETE/UPDATE route. | `001_initial_postgres.sql:676–689` | Add `BEFORE UPDATE OR DELETE` trigger raising exception (`audit logs are append-only`). |
| **DB-006** | **MEDIUM** | **No Schema Checksum / Drift Detection** in `migrate.js`. `schema_migrations` stores only `(version, applied_at)`. | `backend/src/db/migrate.js:14–49` | Store `sha256` checksum of each SQL migration and verify on startup. |
| **DB-007** | **LOW** | **Missing 34 FK Indexes on SQLite** (PG has all 71 indexes). Minor locally; keep SQLite only for dev/test and use PG in prod. | Schema comparison script output | Optional parity if SQLite stays long-term. |
| **DB-008** | **LOW** | **Missing `service_areas` / `reference_regions` table** for Bhagalpur → Bihar → multi-state rollout (PDF Part 60.19, Part 61.17.2, Part 63.15). | Free-text `city`/`state` columns | Add `service_areas` table with `is_active`, `launch_stage`, `min_order_amount`, `delivery_fee_override`. |
| **DB-009** | **LOW** | **Missing Tables for PDF Parts 59–63 Enterprise Features** (not needed as duplicate DBs — add only justified tables later): `outbox_events`, `idempotency_keys` (generic), `user_consents`, `data_retention_policies`, `backup_catalog`/`backup_jobs`, `loyalty_wallets`/`loyalty_transactions`. | PDF Parts 59–63 vs 39 existing tables | Phase incrementally after launch blockers are closed. |

---

## 3. Connection Pool, Transactions & Backup Status

- **PostgreSQL Pool (`connection.js:106–112`):** `max: config.dbPoolMax || 10`, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 10_000`, UTC timezone enforced on every connect & transaction. Missing: `statement_timeout` (recommend `10000ms`–`15000ms` to prevent runaway queries exhausting connections!).
- **Nested Transaction Support:** Uses `AsyncLocalStorage` + `SAVEPOINT` cleanly on both PG and SQLite (`connection.js:155–190, 227–257`).
- **SQLite Runtime Pragmas:** `PRAGMA foreign_keys = ON;`, `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;` (`connection.js:203–207`).
- **Backup & Restore Status:** Local manual copy exists in `c:\Users\chandra\Downloads\zabeat\zabeat special\backend\data\` (`PRAGMA integrity_check = ok`). **Zero automated PostgreSQL `pg_dump`, WAL archiving, PITR, encrypted offsite backups, or scheduled restore drills are configured yet** (see Part 59 in [IMPLEMENTATION_STATUS_REPORT.md](./IMPLEMENTATION_STATUS_REPORT.md)).
