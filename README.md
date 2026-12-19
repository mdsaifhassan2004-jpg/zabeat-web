# Zabeat — Halal Food Ordering & Delivery Platform

Production-structured monorepo for **Zabeat**, containing the centralized backend API, web-based Admin / Restaurant / Delivery portals, Flutter customer mobile application, production PostgreSQL schema, automated tests, and operational documentation.

> **Important Note on External APIs & Data**: No dummy customers, restaurants, menus, or orders are seeded into the database. Only system RBAC roles, permissions, and default configuration keys are seeded. External providers (Payment Gateway, SMS/OTP, Push/FCM, Maps, S3 Storage, PostgreSQL) are cleanly abstracted under `backend/src/providers/` and ready to connect once credentials are provided. See [docs/INTEGRATION_CHECKLIST.md](docs/INTEGRATION_CHECKLIST.md).

## Monorepo Structure

```text
zabeat/
├── backend/              Centralized REST API, security layer, DB migrations & tests
├── admin-panel/          Unified web console (Admin, Restaurant Owner, Delivery Partner)
├── customer_app/         Customer Flutter mobile app (Material 3)
└── docs/                 Architecture, schema, API, security, testing, deployment docs
```

## Quick Start (Local)

```bash
# 1. Configure environment
cp backend/.env.example backend/.env

# 2. Run database migrations & seed system RBAC roles/permissions
npm run migrate
npm run seed:system

# 3. Bootstrap first Super Admin (set env vars in shell, never commit secrets)
# PowerShell:
$env:ADMIN_EMAIL="admin@zabeat.local"
$env:ADMIN_PASSWORD="ChangeMe123!"
npm run bootstrap:admin

# 4. Start backend API + Web Admin/Restaurant/Delivery Portal on http://127.0.0.1:4000
npm start

# 5. Run automated backend tests
npm test
```

## Flutter Customer App

```bash
cd customer_app
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000
flutter test
```

Use `http://127.0.0.1:4000` for desktop/web/iOS simulator or your machine's LAN IP for physical devices.

## Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Database Schema](docs/DATABASE_SCHEMA.md)
- [REST API Documentation](docs/API_DOCUMENTATION.md)
- [Security Architecture](docs/SECURITY.md)
- [Testing Guide](docs/TESTING.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Next Steps: API & Business Integration Checklist](docs/INTEGRATION_CHECKLIST.md)
