# Next Steps — Details & API Credentials Checklist

Share any of the following whenever you are ready to wire live third-party services into Zabeat:

1. **Brand & Business Rules**
   - Operating city/country, currency (currently default `INR`), tax/GST % (`5%`), default platform commission % (`15%`), delivery base fee & per-km charge, support email/phone.
   - Halal verification policy: certifying authorities accepted and required documents checklist.
2. **Database**
   - PostgreSQL connection string (`DATABASE_URL`) and hosting provider (RDS, Supabase, Neon, self-hosted).
3. **Payment Gateway**
   - Choice of provider (Razorpay, Stripe, PhonePe, Cashfree, etc.), API key/secret, webhook signing secret, and enabled methods (`cod`, `upi`, `online`, `card`).
4. **SMS / OTP Provider**
   - Choice of provider (MSG91, Twilio, 2Factor, etc.), API key, sender ID, approved DLT templates (if India).
5. **Push Notifications (Firebase)**
   - `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` (and `google-services.json` / `GoogleService-Info.plist` for Flutter).
6. **Maps & Geolocation**
   - Google Maps or Mapbox API key for live route rendering, geocoding, and traffic-aware ETAs.
7. **Cloud File Storage**
   - S3 / Cloudflare R2 bucket name, region, endpoint, access key, secret key, and CDN base URL.
8. **Domain & Deployment Target**
   - Production API domain (e.g. `https://api.zabeat.com`), Admin Panel domain, and Android package ID (`com.zabeat.customer`).
