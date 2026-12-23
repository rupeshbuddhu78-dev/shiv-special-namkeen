# Payment Recovery Playbook — Shiv Special Namkeen

## Scenario → expected system behaviour

| Customer situation | System behaviour | Recovery |
|---|---|---|
| Closed the app right after paying | Order stays `payment_pending`; worker verifies with Cashfree within ~5 min | Order auto-confirms; notification sent |
| Never returned from the UPI app | Same as above | Auto-confirm or release on expiry |
| Website refreshed mid-payment | Pending order stored in `localStorage` + DB; "Check payment status" button | Manual check + worker |
| Backend restarted during payment | PaymentTransaction rows persist in MongoDB; worker resumes | Automatic |
| Network timeout to Cashfree | Marked **uncertain**, never failed | Worker retries with exponential backoff |
| Cashfree temporarily down | Pending records preserved | Retried; after 20 attempts → manual review queue |
| Double-clicked pay button | Payment session reused (25-min window); atomic confirmation guard | Only one order, one coupon, one reward |
| Multiple successful payments for one order | Flagged `manual_review` + audit entry lists all payment ids | Admin reconciles and refunds the extra via Cashfree dashboard |

## Operator runbook

### A customer says "maine paise diye hain par order confirm nahi hua"

1. Admin app/website → payments section (or `GET /api/admin/payments?search=<orderNo>`).
2. If the transaction is pending → `POST /api/admin/payments/<txnId>/refresh`
   forces a gateway check (safe, idempotent).
3. If it moves to `payment_success`, the order confirms automatically.
4. If manual review (amount mismatch / duplicate / max attempts): compare
   the gateway payment in the Cashfree dashboard, then refund or confirm
   **from the Cashfree dashboard** if the backend refuses to confirm — the
   backend intentionally will not mark unverified payments as successful.

### Refund stuck in `refund_pending`

1. `POST /api/admin/refunds/<refundId>/refresh` — checks the gateway refund
   status by the original refund id.
2. If the gateway shows `SUCCESS`, the local record and the order's return
   state update to `refunded` automatically.
3. If the gateway shows nothing after 3 checks → `manual_review`; verify in
   the Cashfree dashboard before issuing any new refund. **Never** submit a
   second refund for the same order without confirming the first did not
   succeed (the internal refund id is stable — `RET<orderId>` — so
   resubmission is also idempotent at the gateway).

### Worker health

- `GET /health` → `payments.worker.lastRunAt` should advance every
  `PAYMENT_RECONCILIATION_INTERVAL_MS` (default 5 min).
- `lastError` non-null → check backend logs for gateway/DB failures.
- The worker stops when the backend stops; it resumes on restart with no
  manual action. Multiple replicas are safe (DB lease).

### Manual review queue

`GET /api/admin/payments/summary` → `manualReviewCount` and
`webhookIssueCount` show the queues. Each record carries a `PaymentAudit`
history (`paymentaudits` collection) describing exactly what happened and
why.

## What must never be done

- Never delete `paymenttransactions`, `refundtransactions` or
  `paymentaudits` documents — they are the financial audit trail.
- Never mark an online payment successful without gateway verification.
- Never ask a customer to pay again while their transaction is pending or
  uncertain — the system messages already tell them this.
- Never retry a refund submission without checking the original refund
  status first.
