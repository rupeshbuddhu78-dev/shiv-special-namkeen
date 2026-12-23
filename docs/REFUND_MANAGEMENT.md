# Refund Management System

Complete Return, Refund Management and Financial Reporting system for Shiv
Special Namkeen across the Flutter Android app, customer website, admin
dashboard, backend APIs, MongoDB and Firebase notifications.

## 1. Core rule: no customer refund inputs

Customers **only enter a return reason**. The refund method is derived on the
backend from the original **verified** payment:

| Original payment | Refund method | Execution |
|---|---|---|
| Online (Cashfree, verified `payment_success`) | `online` | Automatic original-source Cashfree refund |
| Cash on Delivery (cash confirmed at delivery) | `cash` | Manual cash refund confirmed by admin |
| Online payment with missing verification record | `manual_review` | Blocked from cash payout; resolved by gateway reconciliation or manual financial review |
| Unknown payment method | `manual_review` | Manual financial review |

An uncertain online transaction is **never** automatically converted into a
cash refund. Legacy paid orders are resolved safely by the reconciliation
worker, which flips `manual_review` → `online` only after Cashfree itself
confirms the order is PAID with the exact amount and INR currency.

Removed from both the Android app and the website:

- Refund method selection dropdown
- UPI ID input and validation
- Bank account / refund destination fields

**Backward compatibility:** older installed Android versions still send
`refundMethod` / `upiId` in the POST body. Zod strips unknown keys, so those
requests are accepted and the legacy fields are ignored (`z.object` default).
Legacy `refundMethod: 'upi'` records are still treated as online refunds
everywhere (`isOnlineRefund()` in `src/payments/return-service.js`).

The server **never trusts the frontend** for the refund method — it is
re-derived at every step from the PaymentTransaction record.

## 2. Online payment return workflow

1. Customer opens My Orders → **Return Product** (7-day window,
   non-refundable items blocked, duplicate requests blocked).
2. Customer enters the return reason and submits.
3. Admin receives a return-request notification (push + in-app).
4. Admin accepts or rejects the request (customer is notified).
5. Admin assigns a delivery partner for return pickup.
6. Delivery partner picks up the product and marks **Product Picked Up**
   (delivery role can do nothing else — enforced server-side).
7. Admin physically verifies the product.
8. Admin clicks **Product Received** (admin-only).
9. The backend automatically initiates the eligible Cashfree refund to the
   **original payment source** — no extra refund-initiation button.
10. Customer and admin receive **Refund Initiated** notifications.
11. Cashfree processes the refund.
12. The backend verifies the final status through **verified Cashfree
    webhooks** (HMAC-SHA256 signature + timestamp window + payload-hash
    dedupe) and the background **reconciliation worker**
    (`GET /refunds/{refund_id}`, retry with backoff, manual-review queue).
13. Only after gateway-confirmed `SUCCESS` does the order and admin dashboard
    move to **Refund Successful**. Admins can never manually mark an
    unverified online refund successful.
14. Success notifications are sent to customer and admin, and the financial
    ledger records `online_refund_completed` exactly once (idempotency key).

Duplicate protection: the refund row is created before the gateway call
(`RefundTransaction` lifecycle in `src/payments/refunds.js`), the total refund
is capped at the captured payment, and timeouts keep the refund pending for
reconciliation instead of blind retries.

## 3. Cash on Delivery refund workflow

Same steps 1–8, but after **Product Received** the admin dashboard shows
**Mark Cash Refund as Paid**. Only an authorised admin can use it. The
confirmation dialog (website and Android) shows order number, customer name,
refund amount, payment method and the warning:

> Please confirm that ₹X has actually been refunded to the customer in cash.

Buttons: **Cancel** / **Confirm Cash Refund**.

On confirmation the backend atomically (duplicate-proof status guard):

- marks the refund **Cash Refunded** (`returnRequest.status = 'paid'`)
- records the administrator ID (`processedBy`)
- records the refund amount and accurate date/time (`refundedAt`)
- records the optional admin note
- generates a unique refund reference (`CRN-YYYYMMDD-XXXXXXXX`)
- updates the customer order status
- writes the `cash_refund_completed` financial ledger entry
- sends customer + admin notifications

Cashfree APIs are **never** called for COD transactions and cash refunds are
never auto-completed on product receipt.

## 4. Pre-delivery cancellation

- Admin cancels a paid online order before dispatch → refund is initiated
  automatically to the original payment source, stock is restored exactly
  once, scratch-coupon eligibility is restored exactly once, customer and
  admin are notified, and the refund enters the financial records.
- Unpaid COD cancellation → order cancelled, stock restored, **no** financial
  refund.
- Dispatched/delivered orders follow the normal return workflow.

## 5. API endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/orders/:id/return` | Return request (reason only) |
| PATCH | `/api/orders/:id/return/review` | Admin accept/reject |
| PATCH | `/api/orders/:id/return/assign` | Assign pickup partner |
| PATCH | `/api/orders/:id/return/status` | picked_up / received / paid (legacy cash path) |
| POST | `/api/orders/:id/return/cash-confirm` | Cash refund confirmation (records admin, note, reference) |
| GET | `/api/admin/refunds/summary` | Summary cards (total/today/month/pending/…) |
| GET | `/api/admin/refunds/records` | Unified refund list, server-side pagination + filters |
| GET | `/api/admin/refunds/:orderId/details` | Full record + gateway refund history |
| POST | `/api/admin/refunds/:id/refresh` | Reconcile a gateway refund |
| GET | `/api/admin/reports/export` | CSV / Excel / PDF exports |

Filters on `/records`: `tab` (all, pending, online, cash, successful, failed,
awaiting_receipt, awaiting_cash, manual_review, history), `range` presets
(today, yesterday, last7days, last30days, thisweek, thismonth, lastmonth,
thisyear), custom `from`/`to`, `dateBasis` (requested / initiated /
completed), `search`, `orderNumber`, `refundReference`, `paymentMethod`,
`refundMethod`, `status`, `customer`, `mobile`.

All business date boundaries use **Asia/Kolkata**; database timestamps stay
UTC. Customer mobile numbers are masked (`••••••1234`).

## 6. Database schema changes

`Order.returnRequest` new/changed fields (all backward-compatible additions):

- `refundMethod` enum now `cash | online | upi` (legacy value preserved)
- `refundAmountPaise` — server-calculated eligible refund
- `refundInitiatedAt`, `processedBy`, `events[]` (status history)

New collections:

- `FinancialTransaction` — durable financial ledger (see
  FINANCE_MANAGEMENT.md)
- `Notification` — persistent in-app notifications (see
  REFUND_NOTIFICATIONS.md)

New indexes: `returnRequest.status + requestedAt`, sparse
`returnRequest.refundReference`, ledger/notification indexes. Mongoose
auto-creates collections and indexes on first boot — **no manual migration is
required and no production data is deleted.**

## 7. Files changed

Backend: `src/models.js`, `src/app.js`, `src/finance.js` (new),
`src/report-export.js` (new), `src/payments/return-service.js` (new),
`src/payments/refunds.js`, `src/payments/verification-service.js`,
`src/notifications.js`, `test/refund-management.test.js` (new).

Website: `web/app.js`, `web/account-page.js`, `web/styles.css`.

Android: `mobile_app/lib/main.dart` (Api, return dialog, refund timeline,
cash-refund confirmation, RefundsManagementPage, FinancePage,
NotificationsPage).

## 8. Cashfree dashboard requirements

- Refunds API enabled for the merchant account (original-source refunds).
- Webhook URL configured (existing): `POST /api/payments/webhooks/cashfree`
  with events `PAYMENT_SUCCESS`, `PAYMENT_FAILED`, `REFUND*`.
- No separate payout API is used or required.

## 9. Coolify environment variables

No new variables are required. Existing: `CASHFREE_APP_ID`,
`CASHFREE_SECRET_KEY`, `CASHFREE_ENV`, `CASHFREE_WEBHOOK_SECRET`,
`MONGODB_URI`, `FIREBASE_SERVICE_ACCOUNT_JSON` (optional, else
`GOOGLE_APPLICATION_CREDENTIALS`).

## 10. Android AAB update

- `applicationId`, signing config, Firebase integration are unchanged.
- Build `flutter build appbundle --release` and upload to Play Console as a
  version-code increment. Old installed versions keep working: the old
  `PATCH .../return/status {status:"paid"}` path still functions for COD, and
  legacy return-request fields are ignored by the new backend.

## 11. Rollback

Deployments are git-based through Coolify. Rollback = redeploy the previous
commit. New collections (`financialtransactions`, `notifications`) and new
`returnRequest` sub-fields are additive, so the previous code ignores them
safely. Gateway refunds already submitted to Cashfree remain processed —
roll back the code, not the refunds.

## 12. Remaining limitations

- Refund amounts are full-order refunds (server-capped at the captured
  payment); per-item partial refunds are not yet exposed in the UI.
- Gateway settlement/fee records require Cashfree settlement reports; the
  ledger event types exist but are not auto-imported yet.
- The mobile app shows "Mark all read" for notifications; deep-linking from a
  notification into the exact order detail is listed as a follow-up (the
  orderId is stored on every notification record).
