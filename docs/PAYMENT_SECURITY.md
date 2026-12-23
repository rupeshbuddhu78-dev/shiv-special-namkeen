# Payment Security — Shiv Special Namkeen

## Credential handling

- Cashfree `x-client-id` / `x-client-secret` exist **only** on the backend
  (`config.cashfree` from environment variables). They are never shipped in
  the Flutter app, the website JavaScript, the GitHub repository, API
  responses or logs.
- The webhook secret lives only in `CASHFREE_WEBHOOK_SECRET`.
- `.env.example` contains placeholders only; real values stay in Coolify's
  encrypted environment settings.
- Sandbox and production credentials are kept completely separate via
  `CASHFREE_ENVIRONMENT` (the base URL and credential match are validated by
  `cashfree-config.js`).

## What is never logged or stored

- Secret API keys, authorization headers, customer OTPs, passwords.
- Card numbers, CVV, UPI PIN or OTP — never requested and never stored.
- Raw webhook bodies (only sanitized metadata: ids, statuses, amounts).
- `PaymentTransaction` stores only the metadata listed in the architecture
  doc — payment ids, amounts, statuses and reconciliation state.

## API hardening

| Control | Implementation |
|---|---|
| Strict request validation | zod schemas on every payment endpoint (24-hex object ids, enum bodies) |
| Order ownership | verify/cancel require `retailer: req.user.sub` before the shared service runs |
| Role-based authorization | `allow('retailer', 'customer')` / `allow('admin')` gates |
| Server-side pricing | prices, discounts and totals are computed server-side from the product catalogue (integer paise) |
| Maximum order amount | `PAYMENT_MAX_ORDER_PAISE` (default ₹1,00,000) |
| Rate limiting | global 120/min + payment-specific 20/min on session/verify/cancel + webhook limiter (120/min, gateway-retry tolerant) |
| Return URLs | generated server-side; client-supplied URLs accepted only when https and host is in the trusted origin list; `CASHFREE_RETURN_URL` always overrides |
| Secure errors | clients receive short status messages; details and secrets stay in server logs |
| Webhook auth | HMAC-SHA256 signature + timestamp window + `timingSafeEqual`; no JWT needed |

## Trust boundaries

- Payment success is **only** accepted from Cashfree's own order API
  (fetched server-side) or a signature-verified webhook.
- Client-reported success, Flutter SDK callbacks and browser redirects never
  confirm an order.
- Admin can trigger a refresh/reconciliation but **cannot** manually mark an
  unverified online payment successful — only the gateway decides.
- A failed or dropped payment attempt never downgrades a confirmed order.

## Financial safety invariants

- One successful payment ⇒ one confirmed order, one stock deduction, one
  coupon consumption, one scratch reward, one transaction record, one
  notification (enforced by the atomic `payment_pending → confirmed` guard
  plus idempotent upserts).
- Refunds: unique internal refund id (idempotent), capped at the captured
  payment, marked successful only after gateway confirmation, total refunds
  can never exceed the captured amount.
- Multiple successful payments for one order are flagged for manual review,
  never silently ignored.
- Payment records and audit history are permanent — cancelled and released
  placeholders keep their transaction and audit trail.
