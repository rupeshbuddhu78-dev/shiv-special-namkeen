# Refund Test Report

Date: 2026-12-23 (refund integration fixes) · Node 20+ · `npm test`
(node:test) · mocked payment gateway, no database, no real financial
transactions.

## Backend suite

```
backend $ npm test
# tests 100  pass 100  fail 0
```

82 pre-existing tests still pass — no regression. The previously reported
notification test problems are fixed: mocked database calls now settle while
the mocks are active (no more `users.find()` buffering timeouts) and all
fixtures use valid 24-hex ObjectIds (no more cast warnings).

18 new contract/integration tests in `test/refund-integration.test.js`
(official Cashfree response structures, independently sourced):

| # | Test | Verified behaviour |
|---|---|---|
| 1 | Refund status API URL | `GET /orders/{order_id}/refunds/{refund_id}` with merchant order id + merchant refund id |
| 2 | Merchant refund id separation | `refund_id` = our internal id; `cf_refund_id` stored separately |
| 3 | 13-digit millisecond webhook timestamps | Official ms timestamps accepted; second-based ones rejected |
| 4 | Official REFUND_STATUS_WEBHOOK payload | Routes via `data.refund.order_id` (no `data.order`); completes RefundTransaction, order, ledger, customer + admin notifications |
| 5 | Official AUTO_REFUND_STATUS_WEBHOOK payload | Gateway-initiated refund recorded once on RefundTransaction/order/ledger/notifications |
| 6 | Automatic refund amount mismatch | Goes to manual review, never auto-success |
| 7 | Status response amount mismatch | Never marked SUCCESS |
| 8 | Status response order/refund/currency mismatch | Never marked SUCCESS |
| 9 | Missing verification / unknown payment method | `manual_review`, never cash; cash-confirm impossible |
| 10 | Interrupted submission recovery | `requested` + gateway 404 → re-submitted with the SAME merchant refund id |
| 11 | Uncertain submissions never re-submitted | `refund_pending` + 404 → backoff, no money re-transfer |
| 12 | Concurrent admin receipt confirmations | Exactly one success, one ledger entry |
| 13 | Duplicate webhook deliveries | Acknowledged without reprocessing |
| 14 | Distinct duplicate refund events | Refund completed exactly once |
| 15 | Financial ledger recovery | Failed ledger write retried idempotently |
| 16 | Reconciliation recovery cycle | Received-but-uninitiated refunds re-initiated; missing cash-refund ledger entries recovered |
| 17 | Manual-review gateway resolution | Unverified online payment switched to online refund ONLY after gateway PAID + amount + currency verification |
| 18 | Notification failure isolation | Notification DB failure never interrupts financial completion |

13 tests in `test/refund-management.test.js` (updated for the corrected
refund-method rules — the old test expecting an unverified online payment to
receive a cash refund now asserts `manual_review`):

| # | Test | Verified behaviour |
|---|---|---|
| 1 | Refund management routes are registered | All 13 new endpoints exist (return, cash-confirm, refunds summary/records/details, finance, ledger, export, notifications) |
| 2 | Refund method auto-detected from verified payment | Verified online → `online`; unverified online → `manual_review`; COD → `cash`; unknown method → `manual_review`; legacy `upi` treated as online |
| 3 | Cash refund confirmation records admin/amount/note/reference once | `processedBy`, `refundAmountPaise`, unique `CRN-…` reference, ledger entry; no Cashfree call |
| 4 | Duplicate cash refund confirmation impossible | Second confirm → conflict |
| 5 | Cash refund confirmation rejects online orders | Guard on `refundMethod: 'cash'` |
| 6 | Received online return initiates original-source refund | `RET…` idempotent refund id, order → `refund_pending`, Cashfree reference stored |
| 7 | Pre-delivery cancellation refunds verified online payments only | COD and unverified-online cancellations never call Cashfree; verified online cancellation initiates refund |
| 8 | Gateway-confirmed refund success handled exactly once | One ledger entry (`online_refund_completed:RET1`), legacy `upi` records completed, customer + admin notifications persisted with valid recipients |
| 9 | Financial ledger idempotency | Duplicate key (11000) resolves to `null`, never throws |
| 10 | Finance summary calculation | ₹10,000 + ₹5,000 − ₹1,000 − ₹500 = net ₹13,500; pending refunds reported separately |
| 11 | Notification dedupe | 11000 swallowed; notification failure cannot interrupt flows |
| 12 | Formula-injection protection | `=`, `+`, `-`, `@` cell prefixes escaped in CSV |
| 13 | PDF branding + Indian currency | `%PDF` header, brand name, `Rs. 13,500.00` formatting |

## Flutter analysis

`flutter analyze` was not runnable in this environment (no Flutter SDK
installed); the Dart changes are limited to display labels and button
visibility for the new `manual_review` refund method. Re-run
`flutter analyze` before building.

## Manual / sandbox checks pending before production

The automated suite runs against mocked gateway responses. Before go-live,
repeat in Cashfree Sandbox (never with real money):

1. Sandbox return → received → automatic refund → REFUND_STATUS_WEBHOOK →
   status flips to `refunded` and the notification arrives.
2. Simulated timeout: refund stays `refund_pending`, reconciliation
   completes it once via the official status endpoint, no duplicate refund.
3. COD return full cash flow with the confirmation dialog.
4. Pre-dispatch paid cancellation refund + stock/coupon restoration.
5. Website and old installed app hitting the new endpoints side-by-side.
6. Verify the webhook secret and Cashfree credentials for the target
   environment before enabling automatic refunds.

## Old-client compatibility

The reason-only return schema strips legacy `refundMethod`/`upiId` fields
(zod default behaviour), so old Android versions continue to work; the
legacy `paid` status action remains functional for old admin installs.
