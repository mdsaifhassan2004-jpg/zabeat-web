# Zabeat — Halal Food Ordering & Delivery Platform

Production-structured unified **web monorepo** for **Zabeat**, containing the centralized Node.js REST API backend, responsive Customer Web Application (PWA-ready), web-based Admin / Restaurant / Delivery Operations Console, SQLite & PostgreSQL 16 schemas, automated tests, and operational documentation.

> **Important Note on External APIs & Data**: No dummy customers, restaurants, menus, or orders are seeded into the database. Only system RBAC roles, permissions, and default configuration keys are seeded. External providers (Payment Gateway, SMS/OTP, Email OTP, Push/FCM, Maps, S3 Storage, PostgreSQL) are abstracted under `backend/src/providers/` and ready to connect once credentials are provided in `backend/.env`. See [docs/INTEGRATION_CHECKLIST.md](docs/INTEGRATION_CHECKLIST.md).

## Monorepo Structure

```text
zabeat/
├── backend/              Centralized REST API, security layer, DB migrations & tests
├── web-storefront/       Responsive Customer Web App & PWA served at /order
├── admin-panel/          Unified Operations Console (Admin, Restaurant, Delivery) at /
└── docs/                 Architecture, schema, API, security, testing, deployment docs
```

## Quick Start (Local)

Requires **Node.js `>=22.13.0`**.

```bash
# 1. Install backend dependency (pg)
cd backend
npm install
cd ..

# 2. Configure environment (never commit real secrets)
cp backend/.env.example backend/.env

# 3. Run database migrations & seed system RBAC roles/permissions
npm run migrate
npm run seed:system

# 4. Bootstrap first Super Admin (set env vars in shell, never commit secrets)
# PowerShell:
$env:ADMIN_EMAIL="admin@zabeat.local"
$env:ADMIN_PASSWORD="ChangeMe123!"
npm run bootstrap:admin

# 5. Start the unified Zabeat server (API + Customer Web App + Admin/Partner Console)
npm start

# 6. Run automated backend tests (isolated temporary SQLite)
npm test
```

## Live Local URLs

- **Customer Web App (mobile, tablet, desktop, PWA):** `http://127.0.0.1:4000/order`
- **Admin, Restaurant & Delivery Console:** `http://127.0.0.1:4000/`
- **Health Check:** `http://127.0.0.1:4000/api/health`
- **OpenAPI 3.1 Spec:** `http://127.0.0.1:4000/api/openapi.json`

## Customer Web App (`web-storefront/`)

Zero-build ES-module web application — no separate `npm install` or bundler required. Works on Android browsers, iPhone Safari, tablets, and desktops with responsive navigation, static-only service worker caching (`sw.js`, never caches `/api/*`), and same-origin API integration.

- Syntax-check all frontend JS files:
  - PowerShell: `Get-ChildItem web-storefront/src,admin-panel/src -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }`

## Production Deployment

1. Deploy `backend/`, `web-storefront/`, and `admin-panel/` together behind HTTPS (reverse proxy such as Nginx, Caddy, or Render/Railway/Fly.io).
2. Set `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT`, `DB_CLIENT=postgres`, `DATABASE_URL`, `JWT_SECRET` (32+ chars), `CORS_ALLOWED_ORIGINS`, and real provider keys (`PAYMENT_PROVIDER`, `SMS_PROVIDER`, `EMAIL_PROVIDER`) in your host's secret manager.
3. Run `npm run migrate` and `npm run seed:system`, then `npm start`.
4. Serve both `/` and `/order` over HTTPS so the PWA manifest and service worker activate on mobile browsers.
5. Before enabling live Razorpay Web Checkout JS (`checkout.razorpay.com`), add the narrow Razorpay CSP directive in `backend/src/middleware/securityHeaders.js`.

## Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Database Schema](docs/DATABASE_SCHEMA.md)
- [REST API Documentation](docs/API_DOCUMENTATION.md)
- [Security Architecture](docs/SECURITY.md)
- [Testing Guide](docs/TESTING.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Next Steps: API & Business Integration Checklist](docs/INTEGRATION_CHECKLIST.md)
