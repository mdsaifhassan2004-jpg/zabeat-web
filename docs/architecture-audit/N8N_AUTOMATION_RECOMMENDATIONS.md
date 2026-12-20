# Zabeat — n8n Automation Recommendations (Gap Analysis)

> **Design Rule:** Core order creation, server-side pricing/tax/coupon calculations, payment signature verification, RBAC authorization, halal approval decisions, and financial ledger writes **MUST remain inside the Zabeat Node.js backend** — **never** moved into n8n. n8n should act strictly as a decoupled outbound orchestration/notification/reporting consumer fed by signed webhooks or read-only API endpoints.

*No n8n integration has been implemented yet (audit phase only).*

---

## 1. Recommended Backend Events for n8n Automation

| Event / Schedule | Trigger Source | Justified? | Proposed n8n Workflow | Security Controls |
|---|---|---|---|---|
| **New Order Alert** | `orders.routes.js` (`order_placed` post-commit) | **Yes** | Send WhatsApp/Telegram/Slack/email alert to Ops & restaurant owner fallback if unread after X min | Outbound HMAC-SHA256 header (`X-Zabeat-Webhook-Signature`), non-blocking outbox queue, zero card/OTP data |
| **Restaurant Onboarding & Halal Submission Alert** | `restaurants.routes.js` (`POST /api/partner/restaurants`, `halal-verification`) | **Yes** | Post Slack/email ticket to Verification Admin queue + automated checklist reminder | Send IDs & masked name only — never KYC PDFs or raw document URLs |
| **Delivery Delay / Unassigned Order Alert** | Scheduled poll (every 5 min) or `ready_for_pickup` timer | **Yes** | Escalate orders stuck in `ready_for_pickup` > 10 min or `pending` > 5 min to Ops channel | Dedicated read-only service API key scoped to ops metrics |
| **Support Ticket Notification** | `support.routes.js` (`POST /api/support/tickets`) | **Yes** | Create email/Slack alert for support team with ticket priority & order ref | Redact customer PII beyond masked ID/name |
| **Daily Sales & Ops Digest** | Cron (`0 9 * * *` IST) | **Yes** | Fetch `/api/admin/dashboard` + aggregate CSV summary -> email founders/finance | Dedicated read-only `reports.view` token (not `super_admin`!) |
| **Payment Reconciliation Alert** | Cron (daily) | **Yes** | Compare gateway settled totals vs Zabeat `payments` anomalies -> alert finance admin on mismatch | Read-only check; **never auto-refund or auto-mark paid from n8n** |
| **Scheduled Weekly Restaurant Statement** | Cron (Monday 10:00 IST) | **Yes** | Email weekly payout summary to approved restaurant owners | Read-only earnings summary PDF/HTML link requiring authenticated portal login |
| **Backup Failure Alert** *(Part 59)* | Cron / cloud backup webhook | **Yes** | Page/email engineering on failed `pg_dump`/WAL/restore integrity check | Inbound secret verification |

## 2. Events That Must NEVER Move Into n8n
- Checkout pricing, tax, delivery fee, commission, or coupon eligibility calculations
- Payment verification (`POST /api/payments/verify`, `POST /api/payments/webhook`)
- Refunds or bank payout initiation
- Order status state-machine enforcement (`orderStateMachine.js`)
- Halal verification approval or user RBAC changes
- Delivery OTP generation, encryption, or verification

## 3. Prerequisite Before Wiring n8n
1. Implement a lightweight **`outbox_events` table + dispatcher** (`P62-010`) inside the backend so webhook delivery is retried reliably without slowing down `POST /api/orders`.
2. Add a scoped **read-only service role / API key** (`reports.read`) instead of storing a `super_admin` JWT inside n8n.
3. Sign every outbound webhook with HMAC-SHA256 + timestamp to prevent spoofing and replay.
