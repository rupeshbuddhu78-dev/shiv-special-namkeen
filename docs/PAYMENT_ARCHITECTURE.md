# Payment Architecture — Shiv Special Namkeen

## Overview

All online payments run through Cashfree Payment Gateway (PG API version
`2023-08-01`, production environment). Currency is INR and every internal
monetary amount is stored as **integer paise** — no floating-point arithmetic
is used for money anywhere in the backend.

## Modules

| File | Responsibility |
|---|---|
| `src/payments/cashfree-client.js` | Centralized HTTP client: timeouts (12s, AbortController), retries (GET only, backoff + jitter), structured error classification (`CashfreeError.kind`: timeout/network/auth/invalid/not-found/rate-limit/gateway) |
| `src/payments/models.js` | `PaymentTransaction`, `RefundTransaction`, `WebhookEvent`, `PaymentAudit`, `ReconciliationLock` models with unique/compound indexes |
| `src/payments/verification-service.js` | The single confirmation service (`confirmOnlinePayment`) + session management (`ensurePaymentSession`) + release logic (`releasePendingOrder`) |
| `src/payments/refunds.js` | Refund lifecycle: `requestGatewayRefund`, `refreshRefundStatus` |
| `src/payments/webhook.js` | `POST /api/webhooks/cashfree` with raw-body HMAC signature verification |
| `src/payments/reconciliation.js` | Background worker: lease-based batches, exponential backoff with jitter, manual-review queue |

App wiring lives in `src/app.js`; the worker starts in `src/server.js`.

## Confirmation flow (single source of truth)

Every confirmation path calls `confirmOnlinePayment`:

1. App verify: `POST /api/payments/cashfree/verify`
2. Website verify (same endpoint)
3. Cancellation recovery: `POST /api/payments/cashfree/cancel`
4. Webhook: `PAYMENT_SUCCESS` event
5. Background reconciliation worker
6. Admin refresh: `POST /api/admin/payments/:id/refresh`

The service:

1. Loads the order (`paymentMethod: upi`).
2. Fetches the order **directly from Cashfree** (`GET /orders/{order_id}`).
   Client-reported success, SDK callbacks and redirects are never trusted.
3. Validates order status `PAID`, `order_amount` (parsed to exact integer
   paise), currency `INR`, and the environment (the configured base URL).
4. Performs an **atomic conditional update** (`findOneAndUpdate` on
   `status: 'payment_pending'`) so exactly one caller confirms.
5. Records `PaymentTransaction` = `payment_success`, closes reconciliation.
6. Runs business side effects exactly once: scratch coupon (idempotent
   upsert), coupon consumption, admin push notification (fire-and-forget).
7. Writes a `PaymentAudit` entry.

Uncertain gateway outcomes (timeouts, network errors, 5xx, rate limits)
**never** fail an order — the payment stays pending and the reconciliation
worker retries.

## Payment state vs fulfilment state

`PaymentTransaction.paymentStatus` is the payment state machine:
`payment_pending → payment_processing → payment_success | payment_failed |
payment_expired | payment_cancelled`, plus refund states
(`refund_pending / partially_refunded / refunded`) and `manual_review`.

Order fulfilment status (`confirmed → packed → assigned → dispatched →
delivered / cancelled`) stays on `Order.status` for backward compatibility
with the installed app. The only bridge rule is: **an online order can only
leave `payment_pending` after gateway-verified `PAID`**, enforced inside
`confirmOnlinePayment`'s atomic update.

## Stock, coupon and reward consistency

- Stock is deducted at order creation (atomic conditional `$inc` with
  `stockUnits: { $gte: units }`).
- Payment-pending placeholders are released **exactly once** through
  `releasePendingOrder`: `findOneAndDelete` on `status: 'payment_pending'`
  guards the release; stock is restored, reserved scratch coupons freed and
  the transaction marked terminal.
- COD cancellation restores stock through the same conditional pattern.
- Scratch coupons are minted by upsert on `sourceOrder`, so repeated
  confirmations can never mint a duplicate reward.

The production MongoDB deployment is standalone (no replica set), so
multi-document transactions are not available. All consistency is achieved
with atomic conditional updates (single-document guards), which work on
standalone deployments. The replica-set migration plan is documented in
`docs/PAYMENT_DEPLOYMENT.md`.

## Duplicate payment protection

- `PaymentTransaction.idempotencyKey` is unique (random per session attempt).
- Payment sessions are reused while a valid session exists (25-minute window)
  instead of creating new gateway orders.
- `WebhookEvent.eventId` is the SHA-256 of the raw body — duplicate
  deliveries are acknowledged without reprocessing.
- If multiple successful gateway payments are detected for one order, the
  transaction is flagged `manual_review` and an audit entry records all
  payment IDs — never silently ignored.

## Webhook endpoint

`POST /api/webhooks/cashfree` (mounted **before** the global JSON parser so
the raw body is preserved):

- Signature: `base64(HMAC-SHA256(secret, timestamp + rawBody))` compared with
  `timingSafeEqual`. Rejections return 401.
- Timestamp window: ±10 minutes (configurable) — replays rejected.
- No customer JWT; authentication is the verified gateway signature.
- Events handled: `PAYMENT_SUCCESS`, `PAYMENT_FAILED`,
  `PAYMENT_USER_DROPPED`, `REFUND_*`. Failure events never downgrade a paid
  order — the gateway's own order status is re-checked.
- Verified events are persisted (sanitized payload only) with processing
  errors recorded for the worker to surface.

## Background reconciliation

`startPaymentReconciliationWorker` (from `src/server.js`) runs every 5
minutes by default:

- Acquires a DB lease (`ReconciliationLock`) so multiple replicas never
  process the same batch.
- Processes pending payment transactions and pending refunds in bounded
  batches (default 50) with exponential backoff + jitter
  (30s·2^n capped at 1h).
- After 20 attempts (or an amount mismatch) the record moves to
  `manual_review` and appears in the admin payment summary.
- Gateway unavailability preserves pending records; a network timeout is
  never interpreted as payment failure.
