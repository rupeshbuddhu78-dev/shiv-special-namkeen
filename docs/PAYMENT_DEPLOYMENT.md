# Payment Deployment — Shiv Special Namkeen (Coolify / Hostinger VPS)

## Environment variables

### Existing (unchanged)
- `PORT`, `MONGODB_URI`, `JWT_SECRET`, `CORS_ORIGIN`
- `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENVIRONMENT=production`
- Cloudinary, Firebase, 2Factor variables

For production Coolify, set `CORS_ORIGIN` exactly to:
`https://shivspecial.in,https://www.shivspecial.in`

The backend parses this as an origin allowlist and returns only the matching
request origin. Do not use `*`, include API hostnames, or leave the old website
origins in the deployed variable. Requests without an `Origin` header (such as
native Flutter traffic) remain functional. Retired website hosts return `410
Gone` for ordinary storefront navigation; `www.shivspecial.in` and HTTP
requests to `shivspecial.in` still redirect to the canonical HTTPS website.
Both API hostnames and `/api` payment/webhook paths remain available for compatibility.

### New optional variables
| Name | Default | Purpose |
|---|---|---|
| `CASHFREE_WEBHOOK_SECRET` | *(empty)* | Webhook HMAC secret from the Cashfree dashboard. Without it `POST /api/webhooks/cashfree` returns 503. |
| `CASHFREE_RETURN_URL` | *(empty)* | Server-controlled https return URL; always overrides client-supplied destinations |
| `PAYMENT_RECONCILIATION_INTERVAL_MS` | `300000` | Background worker interval |
| `PAYMENT_RECONCILIATION_BATCH` | `50` | Bounded batch size |
| `PAYMENT_WEBHOOK_MAX_AGE_MS` | `600000` | Webhook timestamp acceptance window |
| `PAYMENT_MAX_ORDER_PAISE` | `10000000` | Maximum order amount (₹1,00,000) |

## Cashfree dashboard configuration (manual steps)

1. Log in to the Cashfree merchant dashboard (production account).
2. **Developers → Webhooks → Add Webhook**:
   - URL: `https://api.shivspecial.in/api/webhooks/cashfree`
   - Events to subscribe:
     - `PAYMENT_SUCCESS`
     - `PAYMENT_FAILED`
     - `PAYMENT_USER_DROPPED`
     - All available `REFUND_*` events (refund status updates)
   - Copy the generated **secret** and set it as `CASHFREE_WEBHOOK_SECRET`
     in Coolify.
3. Verify after deploy: `curl https://api.shivspecial.in/health` →
   `payments.webhook` should be `webhook-configured`.
4. Test with a ₹1 sandbox order or Cashfree's webhook replay tool.

## Domain and CORS verification

After redeploying, verify retired hosts are gone, active redirects preserve paths
and queries, and the API/CORS behavior remains correct:

```bash
curl -I 'https://shivspecialnamkeen.tech/offers?category=Namkeen'
curl -I 'https://www.shivspecialnamkeen.tech/offers?category=Namkeen'
curl -I 'https://www.shivspecial.in/offers?category=Namkeen'
curl -I 'https://shivspecial.in/offers?category=Namkeen'
curl -i -H 'Origin: https://shivspecial.in' https://api.shivspecial.in/health
curl -i -H 'Origin: https://evil.example' https://api.shivspecial.in/health
```

The first two responses should be `410`. The `www` response and an HTTP request
to the canonical host should be `301` with a canonical `Location`; the
allowed CORS response should contain only `Access-Control-Allow-Origin:
https://shivspecial.in`, and the unauthorized response should contain no
`Access-Control-Allow-Origin` header.

## Deployment order

1. **Backup MongoDB** before deploying:
   ```bash
   mongodump --db shiv_special_namkeen --out /backup/$(date +%F)
   ```
   On Coolify the database runs in Docker; take the dump from inside the
   Mongo container or via a mounted volume.
2. Set the new environment variables in the backend service.
3. Redeploy the backend service (new code is pulled from `main`).
4. Verify `/health` shows `cashfree: production-configured` and
   `payments.worker.lastRunAt` advancing every ~5 minutes.
5. Place a small COD order and a small online (UPI) order end-to-end.
6. Check the admin payment summary: `GET /api/admin/payments/summary`.

## Database migration

No destructive migration is required — all changes are additive:

- New collections are created automatically by Mongoose:
  `paymenttransactions`, `refundtransactions`, `webhookevents`,
  `paymentaudits`, `reconciliationlocks`.
- Unique indexes (`idempotencyKey`, `internalRefundId`, `eventId`) are built
  automatically on first write.
- Existing `orders` documents are untouched. Legacy orders paid before this
  release simply have no `PaymentTransaction` row; refunds for them fall
  back to the return-flow amount checks.

### MongoDB replica set (optional, not required)

Standalone MongoDB is fully supported — all money-critical writes use atomic
single-document conditional updates. Multi-document transactions would
require a replica set. Migration plan (only if you later want them):

1. Backup (see above).
2. Stop backend, convert standalone to single-node replica set
   (`rs.initiate()` with the existing data directory).
3. Update `MONGODB_URI` to include `replicaSet=rs0&directConnection=true`.
4. Restart backend and re-run the test order checks.
5. Rollback: restore from the backup dump if `rs.status()` reports failure.

Do **not** change production topology without a fresh backup.

## Background worker

Runs inside the same backend process (started by `src/server.js`) — no
extra Coolify service, queue or Redis is required. It uses a database lease
so it stays correct even if you scale to multiple backend replicas.
Liveness/readiness: `/health` → `payments.worker`.

## Rollback

1. In Coolify, redeploy the previous commit (`04b5cba` or earlier) of the
   backend service.
2. The new collections can stay — the old code ignores them.
3. Remove the webhook subscription in the Cashfree dashboard if desired
   (recommended to keep it; the old code returns 404 and Cashfree retries
   harmlessly).
4. Android/website updates: previous APKs continue to work because
   `POST /api/payments/cashfree/verify` and `/cancel` keep their
   request/response contracts (backward compatible).

## Post-deployment verification checklist

- [ ] `/health` shows `payments.webhook: webhook-configured` and worker timestamps
- [ ] COD order works end to end (regression)
- [ ] Online UPI order: pays, confirms, appears in `GET /api/admin/payments`
- [ ] Abandoned payment: order stays `payment_pending`, worker reconciles or
      releases after expiry, stock restored exactly once
- [ ] Webhook: valid signature accepted (200), invalid signature rejected (401)
- [ ] Refund via return flow creates a `RefundTransaction` and stays
      `refund_pending` until gateway confirmation

## Android update

A new AAB/APK is **required** for the "Check payment status" button on
pending orders (version `1.0.2+6`). The old installed app keeps working
against the new backend without any update — all compatibility-critical API
contracts are preserved.

## Website update

No manual step: `backend/web/` is served by the same backend deployment.
The website gains the "Check payment status" button automatically.
