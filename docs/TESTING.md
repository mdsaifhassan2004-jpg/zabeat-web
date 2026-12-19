# Testing Guide

## Backend Automated Tests

Uses Node.js built-in test runner (`node --test`) against isolated temporary SQLite databases and ephemeral HTTP ports:

```bash
npm test
```

Test suites in `backend/tests/`:
- `auth.test.js`: Registration (customer/partner), admin self-registration blocking, email/phone login, refresh rotation, logout revocation, password reset flow.
- `restaurants.halal.test.js`: Restaurant onboarding defaults (`pending` + `unverified`), owner blocked from self-verifying halal, document upload & admin verification, discovery filters, menu customizations.
- `orders.payments.test.js`: Cart single-restaurant guard, coupon evaluation, server-side checkout pricing, idempotency deduplication, online gateway unconfigured refusal, HMAC-SHA256 signed webhook success & invalid-signature rejection, duplicate webhook guard, 10-state transition machine, cancellation & refunds.
- `delivery.otp.test.js`: Delivery partner onboarding/approval, online availability, accepting delivery, pickup, live GPS location updates, invalid OTP rejection, valid OTP completion, earnings ledger verification.
- `security.test.js`: Unauthorized access, privilege escalation, SQLi/XSS payload handling, invalid file magic-byte upload rejection, private document access control, path traversal rejection.
- `admin.test.js`: Dashboard KPIs, customer activation/deactivation, commissions, CSV report export with formula sanitization, coupons, banners, broadcasts, audit logs.

## Flutter Tests & Static Analysis

```bash
cd customer_app
flutter analyze
flutter test
```
