# Production Deployment Guide

## 1. Prerequisites
- Node.js 22.13+ (LTS 24 recommended)
- PostgreSQL 15+ (apply `backend/src/db/migrations/001_initial_postgres.sql`)
- Reverse proxy (Nginx / Caddy / Cloudflare) terminating TLS 1.2+
- Object storage bucket (AWS S3 / Cloudflare R2) for media & private verification documents

## 2. Backend Configuration
1. Copy `backend/.env.example` to `backend/.env` on the server (or inject via secret manager).
2. Set `NODE_ENV=production`, a strong 48+ char random `JWT_SECRET`, `CORS_ALLOWED_ORIGINS` (exact HTTPS origins), and all provider keys.
3. Run database migrations & system RBAC seed:
   ```bash
   npm run migrate
   npm run seed:system
   ```
4. Bootstrap the first Super Admin once using environment variables, then clear them from the shell:
   ```bash
   ADMIN_EMAIL=owner@yourdomain.com ADMIN_PASSWORD='<strong-password>' npm run bootstrap:admin
   ```
5. Run behind a process manager (PM2 / systemd / container) with health check `GET /api/health`.

## 3. Backups & Monitoring
- Schedule automated daily PostgreSQL backups (`pg_dump` encrypted to off-site storage) with point-in-time recovery.
- Ship structured JSON logs from stdout/stderr to your log aggregator (Datadog, Grafana Loki, CloudWatch). Sensitive keys are automatically redacted by `logger.js`.
- Monitor 5xx rate, webhook failure counts, `PAYMENT_GATEWAY_NOT_CONFIGURED` responses, and `admin_audit_logs`.

## 4. Admin / Partner Web Console
- Served out-of-the-box by the backend when `SERVE_ADMIN_PANEL=true`, or deploy `admin-panel/` statically to Nginx/CDN proxying `/api/*` to the backend.

## 5. Customer React Web App (`web-storefront/`)
```bash
cd web-storefront
npm ci
npm run build
```
Serve `web-storefront/dist/` via the backend at `/order` (automatic when built) or behind your HTTPS reverse proxy so PWA `manifest.json` and `sw.js` work on mobile browsers. Before enabling live Razorpay Web Checkout JS, authorize the narrow Razorpay CSP directive in `backend/src/middleware/securityHeaders.js`.
