# Zabeat Security Architecture

- **Password Hashing**: `crypto.scryptSync` (cost `N=16384`, 16-byte random salt, 64-byte derived key) compared with `crypto.timingSafeEqual`.
- **JWT & Session Rotation**: HS256 short-lived access tokens (`15m`) with issuer & `typ` checks + opaque refresh tokens stored only as SHA-256 hashes, rotated on refresh and revoked on logout/password reset/deactivation.
- **RBAC & Ownership Enforcement**: Every protected route checks JWT, active account status, role or fine-grained permission code (`dashboard.view`, `restaurants.verify_halal`, `payments.refund`, etc.), and record ownership. Self-registration strictly blocks `admin` / `super_admin`.
- **Payment Integrity**: Server calculates every subtotal, customization, coupon discount, tax, delivery fee, and commission inside a DB transaction. Client-reported payment success is rejected; webhooks require raw-body HMAC-SHA256 verification and deduplicate by `provider_payment_id` and `idempotency_key`.
- **Halal Integrity**: Restaurant owners cannot self-approve listings or mark themselves/items `verified` halal.
- **Delivery OTP**: CSPRNG 6-digit OTP stored hashed (`sha256` with server secret), handed off to customer encrypted via AES-256-GCM, verified with max-attempt lockout.
- **Injection & XSS Prevention**: Parameterized SQL queries everywhere, strict input validator, CSV formula neutralization, restrictive CSP headers, and XSS-safe DOM creation (`textContent` only) in `admin-panel/`.
- **Upload Security**: Allow-listed MIME types verified against file magic bytes (`PNG`, `JPEG`, `WEBP`, `PDF`), random UUID storage keys, path traversal guards, and authenticated serving for private KYC/halal docs.
- **Rate Limiting & Audit Logging**: Sliding-window rate limiters for global, auth, and OTP endpoints. Sensitive admin/payment actions write immutable rows to `admin_audit_logs`.
- **Secrets Hygiene**: `.env` is gitignored. Production startup fails fast if `JWT_SECRET` is absent or shorter than 32 characters.
