# Zabeat REST API Reference

Base URL: `/api` · Auth: `Authorization: Bearer <accessToken>` · Content-Type: `application/json`

## Public & System

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health` | Service health & configured provider statuses |
| GET | `/api/config/public` | Currency, tax %, enabled payment methods |
| GET | `/api/home` | Featured/nearby/recommended restaurants, dishes, categories, banners, offers |
| GET | `/api/restaurants` | Search & filter approved restaurants (`q`, `cuisine`, `city`, `priceTier`, `minRating`, `halalVerified`, `openNow`, `lat`, `lng`) |
| GET | `/api/restaurants/:id` | Restaurant details, halal verification metadata, menu, customizations, reviews |
| GET | `/api/categories` | Global active categories |
| GET | `/api/banners` | Active promotional banners |
| GET | `/api/coupons` | Active coupons |

## Authentication & Profile

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/auth/register` | Register `customer`, `restaurant_owner`, or `delivery_partner` (never admin) |
| POST | `/api/auth/login` | Login with email or phone + password |
| POST | `/api/auth/otp/request` | Request OTP (`phone_verify`, `email_verify`, `login`, `password_reset`) |
| POST | `/api/auth/otp/verify` | Verify OTP (returns tokens for `login`) |
| POST | `/api/auth/password/forgot` | Request password reset OTP |
| POST | `/api/auth/password/reset` | Consume OTP, hash new password, revoke all refresh tokens |
| POST | `/api/auth/refresh` | Rotate refresh token & issue new token pair |
| POST | `/api/auth/logout` | Revoke current or all refresh tokens |
| GET / PATCH | `/api/auth/me` | Fetch or update profile |

## Customer Resources

| Method | Path | Description |
| --- | --- | --- |
| GET / POST / PATCH / DELETE | `/api/addresses` / `:id` | Saved delivery addresses |
| GET | `/api/customers/recently-ordered` | Recently ordered items |
| GET / POST | `/api/notifications` / `:id/read` / `read-all` | In-app notifications |
| GET / POST | `/api/support/tickets` | Customer support tickets |

## Cart, Orders & Payments

| Method | Path | Description |
| --- | --- | --- |
| GET / DELETE | `/api/cart` | Server-computed cart summary (`?addressId=` adds distance/ETA/fee) |
| POST / PATCH / DELETE | `/api/cart/items` / `:id` | Add/update/remove cart items (single-restaurant guard) |
| POST | `/api/cart/coupon` | Preview & apply coupon |
| POST | `/api/orders` | Transactional checkout (supports `Idempotency-Key` header) |
| GET | `/api/orders` / `:id` | Order history & detail (includes customer delivery OTP when active) |
| PATCH | `/api/orders/:id/status` | Role- and graph-validated status transition |
| POST | `/api/orders/:id/cancel` | Cancel eligible order |
| POST | `/api/orders/:id/reorder` | Re-populate cart with available items |
| POST | `/api/orders/:id/review` | Submit restaurant & delivery rating (delivered orders only) |
| GET | `/api/payments/order/:orderId` | Payment & refund history |
| POST | `/api/payments/verify` | Server-side verification check (never trusts client status) |
| POST | `/api/payments/webhook` | Raw-body HMAC-SHA256 verified payment webhook |

## Restaurant Partner Portal (`/api/partner/...`)

`GET/POST /api/partner/restaurants`, `PATCH /api/partner/restaurants/:id`, `GET/POST .../documents`, `POST .../halal-verification`, `GET/POST .../categories`, `GET/POST/PATCH/DELETE .../items`, `GET/POST .../promotions`, `GET .../orders`, `GET .../earnings`, `GET .../reports`.

## Delivery Partner Portal (`/api/delivery/...`)

`POST /api/delivery/onboarding`, `GET /api/delivery/profile`, `PATCH /api/delivery/availability`, `GET /api/delivery/assignments`, `POST /api/delivery/orders/:orderId/accept`, `.../reject`, `.../pickup`, `.../location`, `.../complete` (requires `deliveryOtp`), `GET /api/delivery/history`, `GET /api/delivery/earnings`.

## Uploads (`/api/uploads`)

`POST /api/uploads` (base64 validated with MIME + magic bytes), `GET /api/uploads/public/:storageKey`, `GET /api/uploads/private/:id` (owner or authorized admin only).

## Admin Panel (`/api/admin/...`)

Dashboard (`GET /dashboard`), Customers (`GET/PATCH /customers`), Restaurants & Halal (`GET/POST /restaurants/:id/approval`, `/halal-verify`, `PATCH /restaurant-documents/:docId`), Delivery (`GET/POST /delivery-partners/:id/approval`, `POST /orders/:orderId/assign-delivery`), Orders & Refunds (`GET/PATCH /orders`, `POST /orders/:id/refund`), Catalog (`/categories`, `/food-items`), Finance (`/finance/overview`, `/finance/commissions`, `/finance/export.csv`), Marketing (`/coupons`, `/banners`, `/notifications/broadcast`), Operations (`/reviews`, `/support/tickets`, `/roles`, `/audit-logs`, `/settings`).
