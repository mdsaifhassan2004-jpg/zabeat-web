# Zabeat — API Audit Report

> **Total Registered Backend Routes:** **118** (extracted directly from `backend/src/modules/*/*.routes.js` at commit `8ac86e2`).
> **Note:** Routes use `/api/...` (unversioned; no `/api/v1/` prefix). No OpenAPI/Swagger specification exists yet. Cross-check shows **75** routes matched in automated backend test files and **43** routes without direct automated test path hits.
> **Known Critical API Defect:** `POST /api/admin/finance/settlements/:type/:id/settle` fails with HTTP 500 because `payout_reference` column is missing from `restaurant_earnings` and `delivery_earnings` in both PG/SQLite schemas and live `backend/data/zabeat.sqlite`.
> **Postman Files (safe placeholders, no secrets):** [zabeat.postman_collection.json](./zabeat.postman_collection.json) · [zabeat.local.postman_environment.json](./zabeat.local.postman_environment.json)

## Error Response Format (Global — `backend/src/app.js:139–160`)
All errors return JSON: `{ "error": { "code": "...", "message": "...", "details": ... } }` with HTTP codes `400` (`BAD_REQUEST`), `401` (`UNAUTHORIZED`/`TOKEN_INVALID`), `403` (`FORBIDDEN`/`CSRF_BLOCKED`), `404` (`NOT_FOUND`), `409` (`CONFLICT`/`INVALID_ORDER_TRANSITION`), `422` (`VALIDATION_ERROR`/`INVALID_FILE_SIGNATURE`), `429` (`RATE_LIMITED`), `503` (`PAYMENT_GATEWAY_NOT_CONFIGURED`), `500` (`INTERNAL_ERROR`).

## Complete Route Inventory (118 Routes)

| # | Method | Endpoint | Auth | Role / Guard | Source Line | Automated Test |
|---:|---|---|---|---|---|---|
| 1 | `GET` | `/api/admin/dashboard` | Yes (Bearer JWT) | requirePermission('dashboard.view' | `backend/src/modules/admin/admin.routes.js:25` | Referenced in test |
| 2 | `GET` | `/api/admin/customers` | Yes (Bearer JWT) | requirePermission('customers.manage' | `backend/src/modules/admin/admin.routes.js:67` | Referenced in test |
| 3 | `GET` | `/api/admin/customers/:id` | Yes (Bearer JWT) | requirePermission('customers.manage' | `backend/src/modules/admin/admin.routes.js:94` | Referenced in test |
| 4 | `PATCH` | `/api/admin/customers/:id/status` | Yes (Bearer JWT) | requirePermission('customers.manage' | `backend/src/modules/admin/admin.routes.js:111` | Referenced in test |
| 5 | `GET` | `/api/admin/restaurants` | Yes (Bearer JWT) | requirePermission('restaurants.manage' | `backend/src/modules/admin/admin.routes.js:132` | Referenced in test |
| 6 | `GET` | `/api/admin/restaurants/:id` | Yes (Bearer JWT) | requirePermission('restaurants.manage' | `backend/src/modules/admin/admin.routes.js:163` | Referenced in test |
| 7 | `POST` | `/api/admin/restaurants/:id/approval` | Yes (Bearer JWT) | requirePermission('restaurants.manage' | `backend/src/modules/admin/admin.routes.js:180` | Referenced in test |
| 8 | `POST` | `/api/admin/restaurants/:id/halal-verify` | Yes (Bearer JWT) | requirePermission('restaurants.verify_halal' | `backend/src/modules/admin/admin.routes.js:223` | Referenced in test |
| 9 | `PATCH` | `/api/admin/restaurant-documents/:docId` | Yes (Bearer JWT) | requirePermission('restaurants.manage' | `backend/src/modules/admin/admin.routes.js:286` | **Untested** |
| 10 | `GET` | `/api/admin/delivery-partners` | Yes (Bearer JWT) | requirePermission('delivery.manage' | `backend/src/modules/admin/admin.routes.js:307` | Referenced in test |
| 11 | `POST` | `/api/admin/delivery-partners/:id/approval` | Yes (Bearer JWT) | requirePermission('delivery.manage' | `backend/src/modules/admin/admin.routes.js:335` | Referenced in test |
| 12 | `POST` | `/api/admin/orders/:orderId/assign-delivery` | Yes (Bearer JWT) | requirePermission('delivery.manage' | `backend/src/modules/admin/admin.routes.js:367` | **Untested** |
| 13 | `GET` | `/api/admin/orders` | Yes (Bearer JWT) | requirePermission('orders.manage' | `backend/src/modules/admin/admin.routes.js:417` | Referenced in test |
| 14 | `PATCH` | `/api/admin/orders/:id/status` | Yes (Bearer JWT) | requirePermission('orders.manage' | `backend/src/modules/admin/admin.routes.js:451` | **Untested** |
| 15 | `POST` | `/api/admin/orders/:id/refund` | Yes (Bearer JWT) | requirePermission('payments.refund' | `backend/src/modules/admin/admin.routes.js:466` | Referenced in test |
| 16 | `GET` | `/api/admin/categories` | Yes (Bearer JWT) | requirePermission('catalog.manage' | `backend/src/modules/admin/admin.routes.js:482` | Referenced in test |
| 17 | `POST` | `/api/admin/categories` | Yes (Bearer JWT) | requirePermission('catalog.manage' | `backend/src/modules/admin/admin.routes.js:492` | Referenced in test |
| 18 | `PATCH` | `/api/admin/categories/:id` | Yes (Bearer JWT) | requirePermission('catalog.manage' | `backend/src/modules/admin/admin.routes.js:513` | **Untested** |
| 19 | `GET` | `/api/admin/food-items` | Yes (Bearer JWT) | requirePermission('catalog.manage' | `backend/src/modules/admin/admin.routes.js:531` | **Untested** |
| 20 | `PATCH` | `/api/admin/food-items/:id` | Yes (Bearer JWT) | requirePermission('catalog.manage' | `backend/src/modules/admin/admin.routes.js:542` | **Untested** |
| 21 | `GET` | `/api/admin/finance/overview` | Yes (Bearer JWT) | requirePermission('finance.manage' | `backend/src/modules/admin/admin.routes.js:563` | **Untested** |
| 22 | `POST` | `/api/admin/finance/commissions` | Yes (Bearer JWT) | requirePermission('finance.manage' | `backend/src/modules/admin/admin.routes.js:601` | Referenced in test |
| 23 | `POST` | `/api/admin/finance/settlements/:type/:id/settle` | Yes (Bearer JWT) | requirePermission('finance.manage' | `backend/src/modules/admin/admin.routes.js:620` | **Untested** |
| 24 | `GET` | `/api/admin/finance/export.csv` | Yes (Bearer JWT) | requirePermission('finance.manage' | `backend/src/modules/admin/admin.routes.js:643` | Referenced in test |
| 25 | `GET` | `/api/admin/coupons` | Yes (Bearer JWT) | requirePermission('marketing.manage' | `backend/src/modules/admin/admin.routes.js:667` | Referenced in test |
| 26 | `POST` | `/api/admin/coupons` | Yes (Bearer JWT) | requirePermission('marketing.manage' | `backend/src/modules/admin/admin.routes.js:671` | Referenced in test |
| 27 | `PATCH` | `/api/admin/coupons/:id` | Yes (Bearer JWT) | requirePermission('marketing.manage' | `backend/src/modules/admin/admin.routes.js:700` | **Untested** |
| 28 | `GET` | `/api/admin/banners` | Yes (Bearer JWT) | requirePermission('marketing.manage' | `backend/src/modules/admin/admin.routes.js:708` | **Untested** |
| 29 | `POST` | `/api/admin/banners` | Yes (Bearer JWT) | requirePermission('marketing.manage' | `backend/src/modules/admin/admin.routes.js:712` | **Untested** |
| 30 | `POST` | `/api/admin/notifications/broadcast` | Yes (Bearer JWT) | requirePermission('marketing.manage' | `backend/src/modules/admin/admin.routes.js:734` | Referenced in test |
| 31 | `GET` | `/api/admin/reviews` | Yes (Bearer JWT) | requirePermission('support.manage' | `backend/src/modules/admin/admin.routes.js:761` | **Untested** |
| 32 | `PATCH` | `/api/admin/reviews/:id` | Yes (Bearer JWT) | requirePermission('support.manage' | `backend/src/modules/admin/admin.routes.js:773` | **Untested** |
| 33 | `GET` | `/api/admin/support/tickets` | Yes (Bearer JWT) | requirePermission('support.manage' | `backend/src/modules/admin/admin.routes.js:783` | **Untested** |
| 34 | `PATCH` | `/api/admin/support/tickets/:id` | Yes (Bearer JWT) | requirePermission('support.manage' | `backend/src/modules/admin/admin.routes.js:792` | **Untested** |
| 35 | `GET` | `/api/admin/roles` | Yes (Bearer JWT) | requirePermission('roles.manage' | `backend/src/modules/admin/admin.routes.js:809` | **Untested** |
| 36 | `PUT` | `/api/admin/roles/:roleId/permissions` | Yes (Bearer JWT) | requirePermission('roles.manage' | `backend/src/modules/admin/admin.routes.js:823` | **Untested** |
| 37 | `GET` | `/api/admin/audit-logs` | Yes (Bearer JWT) | requirePermission('audit.view' | `backend/src/modules/admin/admin.routes.js:845` | Referenced in test |
| 38 | `GET` | `/api/admin/settings` | Yes (Bearer JWT) | requirePermission('settings.manage' | `backend/src/modules/admin/admin.routes.js:857` | Referenced in test |
| 39 | `PUT` | `/api/admin/settings` | Yes (Bearer JWT) | requirePermission('settings.manage' | `backend/src/modules/admin/admin.routes.js:867` | Referenced in test |
| 40 | `POST` | `/api/auth/register` | No | Public (authLimiter 20/m) | `backend/src/modules/auth/auth.routes.js:90` | Referenced in test |
| 41 | `POST` | `/api/auth/login` | No | Public (authLimiter 20/m) | `backend/src/modules/auth/auth.routes.js:147` | Referenced in test |
| 42 | `POST` | `/api/auth/otp/request` | No | Public (otpLimiter 5/10m) | `backend/src/modules/auth/auth.routes.js:176` | Referenced in test |
| 43 | `POST` | `/api/auth/otp/verify` | No | Public (otpLimiter 5/10m) | `backend/src/modules/auth/auth.routes.js:209` | **Untested** |
| 44 | `POST` | `/api/auth/password/forgot` | No | Public (otpLimiter 5/10m) | `backend/src/modules/auth/auth.routes.js:254` | **Untested** |
| 45 | `POST` | `/api/auth/password/reset` | No | Public (otpLimiter 5/10m) | `backend/src/modules/auth/auth.routes.js:280` | **Untested** |
| 46 | `POST` | `/api/auth/password/change` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/auth/auth.routes.js:319` | Referenced in test |
| 47 | `POST` | `/api/auth/refresh` | No | Public (authLimiter 20/m) | `backend/src/modules/auth/auth.routes.js:384` | Referenced in test |
| 48 | `POST` | `/api/auth/logout` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/auth/auth.routes.js:403` | Referenced in test |
| 49 | `GET` | `/api/auth/me` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/auth/auth.routes.js:419` | Referenced in test |
| 50 | `PATCH` | `/api/auth/me` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/auth/auth.routes.js:440` | Referenced in test |
| 51 | `GET` | `/api/cart` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/cart/cart.routes.js:177` | Referenced in test |
| 52 | `POST` | `/api/cart/items` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/cart/cart.routes.js:182` | Referenced in test |
| 53 | `PATCH` | `/api/cart/items/:id` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/cart/cart.routes.js:239` | **Untested** |
| 54 | `DELETE` | `/api/cart/items/:id` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/cart/cart.routes.js:268` | **Untested** |
| 55 | `DELETE` | `/api/cart` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/cart/cart.routes.js:280` | Referenced in test |
| 56 | `POST` | `/api/cart/coupon` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/cart/cart.routes.js:290` | Referenced in test |
| 57 | `GET` | `/api/addresses` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:15` | Referenced in test |
| 58 | `POST` | `/api/addresses` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:23` | Referenced in test |
| 59 | `PATCH` | `/api/addresses/:id` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:60` | **Untested** |
| 60 | `DELETE` | `/api/addresses/:id` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:100` | **Untested** |
| 61 | `GET` | `/api/notifications` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:109` | Referenced in test |
| 62 | `POST` | `/api/notifications/:id/read` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:123` | **Untested** |
| 63 | `POST` | `/api/notifications/read-all` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:128` | **Untested** |
| 64 | `GET` | `/api/customers/recently-ordered` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/customers/customers.routes.js:134` | **Untested** |
| 65 | `POST` | `/api/delivery/onboarding` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:24` | Referenced in test |
| 66 | `GET` | `/api/delivery/profile` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:63` | **Untested** |
| 67 | `PATCH` | `/api/delivery/availability` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:69` | Referenced in test |
| 68 | `GET` | `/api/delivery/assignments` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:87` | Referenced in test |
| 69 | `POST` | `/api/delivery/orders/:orderId/accept` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:125` | Referenced in test |
| 70 | `POST` | `/api/delivery/orders/:orderId/reject` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:194` | **Untested** |
| 71 | `POST` | `/api/delivery/orders/:orderId/pickup` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:220` | Referenced in test |
| 72 | `POST` | `/api/delivery/orders/:orderId/location` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:244` | Referenced in test |
| 73 | `POST` | `/api/delivery/orders/:orderId/complete` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:285` | Referenced in test |
| 74 | `GET` | `/api/delivery/history` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:327` | **Untested** |
| 75 | `GET` | `/api/delivery/earnings` | Yes (Bearer JWT) | Role: `delivery_partner` | `backend/src/modules/delivery/delivery.routes.js:345` | Referenced in test |
| 76 | `POST` | `/api/orders` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:216` | Referenced in test |
| 77 | `GET` | `/api/orders` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:407` | Referenced in test |
| 78 | `GET` | `/api/orders/:id` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:437` | Referenced in test |
| 79 | `GET` | `/api/orders/:id/events` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:457` | Referenced in test |
| 80 | `PATCH` | `/api/orders/:id/status` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:500` | Referenced in test |
| 81 | `POST` | `/api/orders/:id/cancel` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:516` | Referenced in test |
| 82 | `POST` | `/api/orders/:id/reorder` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:527` | **Untested** |
| 83 | `POST` | `/api/orders/:id/review` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/orders/orders.routes.js:569` | Referenced in test |
| 84 | `GET` | `/api/payments/order/:orderId` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/payments/payments.routes.js:12` | **Untested** |
| 85 | `POST` | `/api/payments/verify` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/payments/payments.routes.js:26` | Referenced in test |
| 86 | `POST` | `/api/payments/retry` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/payments/payments.routes.js:87` | Referenced in test |
| 87 | `POST` | `/api/payments/cancel` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/payments/payments.routes.js:140` | Referenced in test |
| 88 | `POST` | `/api/payments/webhook` | No | Public (none) | `backend/src/modules/payments/payments.routes.js:163` | Referenced in test |
| 89 | `GET` | `/api/home` | No | Public (none) | `backend/src/modules/restaurants/restaurants.routes.js:77` | **Untested** |
| 90 | `GET` | `/api/restaurants` | No | Public (none) | `backend/src/modules/restaurants/restaurants.routes.js:149` | Referenced in test |
| 91 | `GET` | `/api/restaurants/:id` | No | Public (none) | `backend/src/modules/restaurants/restaurants.routes.js:256` | Referenced in test |
| 92 | `GET` | `/api/partner/restaurants` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:348` | Referenced in test |
| 93 | `POST` | `/api/partner/restaurants` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:355` | Referenced in test |
| 94 | `PATCH` | `/api/partner/restaurants/:id` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:406` | Referenced in test |
| 95 | `POST` | `/api/partner/restaurants/:id/documents` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:453` | Referenced in test |
| 96 | `GET` | `/api/partner/restaurants/:id/documents` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:477` | Referenced in test |
| 97 | `POST` | `/api/partner/restaurants/:id/halal-verification` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:495` | Referenced in test |
| 98 | `GET` | `/api/partner/restaurants/:id/categories` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:523` | Referenced in test |
| 99 | `POST` | `/api/partner/restaurants/:id/categories` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:532` | Referenced in test |
| 100 | `GET` | `/api/partner/restaurants/:id/items` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:552` | Referenced in test |
| 101 | `POST` | `/api/partner/restaurants/:id/items` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:566` | Referenced in test |
| 102 | `PATCH` | `/api/partner/restaurants/:id/items/:itemId` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:636` | Referenced in test |
| 103 | `DELETE` | `/api/partner/restaurants/:id/items/:itemId` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:669` | Referenced in test |
| 104 | `GET` | `/api/partner/restaurants/:id/promotions` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:676` | **Untested** |
| 105 | `POST` | `/api/partner/restaurants/:id/promotions` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:683` | **Untested** |
| 106 | `GET` | `/api/partner/restaurants/:id/orders` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:707` | **Untested** |
| 107 | `GET` | `/api/partner/restaurants/:id/earnings` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:734` | Referenced in test |
| 108 | `GET` | `/api/partner/restaurants/:id/reports` | Yes (Bearer JWT) | Role: `restaurant_owner` / `admin` / `super_admin` | `backend/src/modules/restaurants/restaurants.routes.js:758` | Referenced in test |
| 109 | `GET` | `/api/categories` | No | Public (none) | `backend/src/modules/restaurants/restaurants.routes.js:800` | **Untested** |
| 110 | `GET` | `/api/health` | Yes (Bearer JWT) | (ctx | `backend/src/modules/support/support.routes.js:8` | Referenced in test |
| 111 | `GET` | `/api/config/public` | No | Public (none) | `backend/src/modules/support/support.routes.js:24` | **Untested** |
| 112 | `GET` | `/api/banners` | No | Public (none) | `backend/src/modules/support/support.routes.js:38` | **Untested** |
| 113 | `GET` | `/api/coupons` | No | Public (none) | `backend/src/modules/support/support.routes.js:50` | **Untested** |
| 114 | `GET` | `/api/support/tickets` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/support/support.routes.js:63` | **Untested** |
| 115 | `POST` | `/api/support/tickets` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/support/support.routes.js:71` | **Untested** |
| 116 | `POST` | `/api/uploads` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/uploads/uploads.routes.js:19` | Referenced in test |
| 117 | `GET` | `/api/uploads/public/:storageKey` | No | Public (none) | `backend/src/modules/uploads/uploads.routes.js:56` | **Untested** |
| 118 | `GET` | `/api/uploads/private/:id` | Yes (Bearer JWT) | Authenticated (any role; object-level checks apply) | `backend/src/modules/uploads/uploads.routes.js:75` | Referenced in test |

## Routes Missing Direct Automated Backend Tests (43)

Prioritize adding integration tests for:
1. `POST /api/admin/finance/settlements/:type/:id/settle` (currently crashes with HTTP 500 — **BUG-001**)
2. `POST /api/auth/otp/verify`, `POST /api/auth/password/forgot`, `POST /api/auth/password/reset`
3. `PATCH /api/cart/items/:id`, `DELETE /api/cart/items/:id`, `PATCH /api/addresses/:id`, `DELETE /api/addresses/:id`
4. `POST /api/admin/orders/:orderId/assign-delivery`, `PATCH /api/admin/orders/:id/status`, `PUT /api/admin/roles/:roleId/permissions`
5. `POST /api/orders/:id/reorder`, `POST /api/delivery/orders/:orderId/reject`, `GET /api/payments/order/:orderId`

Full untested list (43): `PATCH /api/admin/restaurant-documents/:docId`, `POST /api/admin/orders/:orderId/assign-delivery`, `PATCH /api/admin/orders/:id/status`, `PATCH /api/admin/categories/:id`, `GET /api/admin/food-items`, `PATCH /api/admin/food-items/:id`, `GET /api/admin/finance/overview`, `POST /api/admin/finance/settlements/:type/:id/settle`, `PATCH /api/admin/coupons/:id`, `GET /api/admin/banners`, `POST /api/admin/banners`, `GET /api/admin/reviews`, `PATCH /api/admin/reviews/:id`, `GET /api/admin/support/tickets`, `PATCH /api/admin/support/tickets/:id`, `GET /api/admin/roles`, `PUT /api/admin/roles/:roleId/permissions`, `POST /api/auth/otp/verify`, `POST /api/auth/password/forgot`, `POST /api/auth/password/reset`, `PATCH /api/cart/items/:id`, `DELETE /api/cart/items/:id`, `PATCH /api/addresses/:id`, `DELETE /api/addresses/:id`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`, `GET /api/customers/recently-ordered`, `GET /api/delivery/profile`, `POST /api/delivery/orders/:orderId/reject`, `GET /api/delivery/history`, `POST /api/orders/:id/reorder`, `GET /api/payments/order/:orderId`, `GET /api/home`, `GET /api/partner/restaurants/:id/promotions`, `POST /api/partner/restaurants/:id/promotions`, `GET /api/partner/restaurants/:id/orders`, `GET /api/categories`, `GET /api/config/public`, `GET /api/banners`, `GET /api/coupons`, `GET /api/support/tickets`, `POST /api/support/tickets`, `GET /api/uploads/public/:storageKey`.

## Documentation Drift Found (`docs/API_DOCUMENTATION.md`)
Existing `docs/API_DOCUMENTATION.md` omits several implemented routes: `POST /api/auth/password/change`, `POST /api/payments/retry`, `POST /api/payments/cancel`, `GET /api/orders/:id/events` (SSE), `POST /api/admin/finance/settlements/:type/:id/settle`.
