# Refund Test Report

Date: 2026-12-23 · Node 20+ · `npm test` (node:test) · mocked payment gateway,
no database, no real financial transactions.

## Backend suite

```
backend $ npm test
# tests 82  pass 82  fail 0
```

69 pre-existing tests (payments, webhooks, reconciliation, contracts,
notifications, pagination, security profile) still pass — no regression.

13 new tests in `test/refund-management.test.js`:

| # | Test | Verified behaviour |
|---|---|---|
| 1 | Refund management routes are registered | All 13 new endpoints exist (return, cash-confirm, refunds summary/records/details, finance, ledger, export, notifications) |
| 2 | Refund method auto-detected from verified payment | Verified online → `online`; unverified online → `cash`; COD → `cash`; legacy `upi` treated as online |
| 3 | Cash refund confirmation records admin/amount/note/reference once | `processedBy`, `refundAmountPaise`, unique `CRN-…` reference, ledger entry; no Cashfree call |
| 4 | Duplicate cash refund confirmation impossible | Second confirm → conflict |
| 5 | Cash refund confirmation rejects online orders | Guard on `refundMethod: 'cash'` |
| 6 | Received online return initiates original-source refund | `RET…` idempotent refund id, order → `refund_pending`, Cashfree reference stored |
| 7 | Pre-delivery cancellation refunds verified online payments only | COD cancellation never calls Cashfree; online cancellation initiates refund |
| 8 | Gateway-confirmed refund success handled exactly once | One ledger entry (`online_refund_completed:RET1`), legacy `upi` records completed, customer + admin notifications created |
| 9 | Financial ledger idempotency | Duplicate key (11000) resolves to `null`, never throws |
| 10 | Finance summary calculation | ₹10,000 + ₹5,000 − ₹1,000 − ₹500 = net ₹13,500; pending refunds reported separately |
| 11 | Notification dedupe | 11000 swallowed; notification failure cannot interrupt flows |
| 12 | Formula-injection protection | `=`, `+`, `-`, `@` cell prefixes escaped in CSV |
| 13 | PDF branding + Indian currency | `%PDF` header, brand name, `Rs. 13,500.00` formatting |

## Flutter analysis

```
mobile_app $ flutter analyze   (Flutter 3.50.4, project pubspec)
0 errors · 0 new warnings introduced
```

The remaining ~140 info-level lints are the codebase's pre-existing style
patterns (single-line ifs, `prefer_const`) and deprecated-`material.dart`
infos in the template test file — identical class of issues as before the
change. Note: resolving dependencies required a current Flutter SDK
(`geocoding ^5.1.0` resolves against Dart ≥3.12).

## Manual / sandbox checks pending before production

The automated suite runs against mocked gateway responses. Before go-live,
repeat in Cashfree Sandbox (never with real money):

1. Sandbox return → received → automatic refund → webhook SUCCESS → status
   flips to `refunded` and the notification arrives.
2. Simulated timeout: refund stays `refund_pending`, reconciliation
   completes it once, no duplicate refund.
3. COD return full cash flow with the confirmation dialog.
4. Pre-dispatch paid cancellation refund + stock/coupon restoration.
5. Website and old installed app hitting the new endpoints side-by-side.

## Old-client compatibility

The reason-only return schema strips legacy `refundMethod`/`upiId` fields
(zod default behaviour), so old Android versions continue to work; the
legacy `paid` status action remains functional for old admin installs.
