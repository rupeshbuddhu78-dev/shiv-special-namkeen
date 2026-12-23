# Payment Test Report — Shiv Special Namkeen

## Automated tests

Full backend suite: `npm test` → **69/69 passing** (53 pre-existing + 16 new
payment tests in `test/payments.test.js`). All Cashfree interactions are
mocked — no real payments, refunds or gateway credentials were used.

### New payment tests (mocked Cashfree)

| # | Scenario | Result |
|---|---|---|
| 1 | Strict integer-paise amount parsing (incl. invalid/3-decimal/negative rejection) | pass |
| 2 | Webhook HMAC signature: valid, wrong secret, replay window, missing body | pass |
| 3 | Successful payment: amount/currency verified, exactly one atomic confirm | pass |
| 4 | Repeated/concurrent confirmation is idempotent, side effects not repeated | pass |
| 5 | Amount mismatch and currency mismatch → manual review | pass |
| 6 | Gateway timeout → payment stays pending, never failed | pass |
| 7 | Unpaid gateway order → `not_paid`, order untouched | pass |
| 8 | Terminal outcome releases placeholder, stock and coupon exactly once | pass |
| 9 | `PAYMENT_FAILED` webhook never downgrades a confirmed order | pass |
| 10 | Webhook invalid signature rejected (401); duplicate delivery acked | pass |
| 11 | Refund idempotent per internal refund id | pass |
| 12 | Refund can never exceed captured payment | pass |
| 13 | Refund stays pending until gateway confirmation | pass |
| 14 | Uncertain refund submission stays pending (reconciled, not failed) | pass |
| 15 | Reconciliation worker respects the DB lease | pass |
| 16 | Cashfree client: POST never blindly retried; GET retried with backoff | pass |

### Regression coverage (pre-existing suite, still passing)

- COD checkout, OTP, auth, products, orders, returns, coupons, scratch
  offers, pagination, security profile, guest storefront.

## Manual/integration checks performed

- `/health` returns payment worker + webhook configuration status.
- Webhook router receives the raw body before the JSON parser (verified via
  the endpoint tests above).
- All payment endpoints keep their request/response contracts, so
  currently installed Android builds (1.0.0+4 and earlier) and the website
  remain compatible.

## Tests that could NOT be executed in this environment

Honest disclosure — these require live infrastructure and were **not** run:

1. Real Cashfree production payments/refunds (explicitly out of scope and
   unsafe to automate).
2. Cashfree sandbox end-to-end flows (no sandbox credentials in this
   environment).
3. Live webhook delivery from Cashfree servers (signature logic is
   unit-tested; the dashboard subscription must be verified after deploy).
4. Flutter `flutter analyze` / `flutter test` (no Flutter SDK on this
   machine; CI builds the app and would fail on compile errors).
5. Long-running reconciliation timing behaviour (backoff/jitter logic is
   unit-level; real cadence should be observed on the VPS via `/health`).
6. MongoDB index creation on a live database (indexes are created by Mongoose
   on first write; verify with `db.paymenttransactions.getIndexes()`).

These are listed in the deployment checklist in
`docs/PAYMENT_DEPLOYMENT.md` for post-deploy verification.
