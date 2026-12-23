# Finance Management

Accurate financial records for Shiv Special Namkeen, built on a durable
MongoDB ledger (`FinancialTransaction` collection, `src/finance.js`).

## Financial model

```
Total Collected Amount  = Verified Online Collections + Actually Collected COD
Total Completed Refunds = Successful Online Refunds  + Confirmed Cash Refunds
Net Collected Revenue   = Total Collected Amount - Total Completed Refunds
```

Example: online collected ₹10,000 + cash collected ₹5,000 = ₹15,000 total
collected. Online refunded ₹1,000 + cash refunded ₹500 = ₹1,500 completed
refunds. **Net collected revenue = ₹13,500.**

Rules enforced by the implementation:

- Pending or failed payments are never counted as collected revenue.
- Pending refunds are displayed as a **separate liability** and never netted
  into completed refund figures.
- Net collection is never labelled as business profit.
- Gateway settlements and received customer payments remain separate concepts
  (settlement/fee ledger event types exist for future import).
- Money is stored as **integer paise**; date-wise reporting uses actual
  financial event timestamps (`occurredAt`), never order creation dates.

## Ledger event types

`online_payment_received`, `cod_payment_collected`,
`online_refund_initiated`, `online_refund_completed`,
`cash_refund_completed`, `payment_adjustment`, `refund_adjustment`,
`settlement_received`, `gateway_fee_recorded`.

Each record carries: `transactionId`, `orderId`, `orderNumber`, `customerId`,
`transactionType`, `paymentMethod`, `refundMethod`, `amountPaise`, `currency`,
`transactionStatus`, `gatewayReference`, `refundReference`, `processedBy`,
`occurredAt`, `createdAt`, `idempotencyKey`, `auditReference`.

- A **unique idempotency key** per real-world event makes duplicate webhook +
  reconciliation paths impossible to double-count.
- Completed financial history is immutable; corrections use compensating
  entries (`*_adjustment`); nothing is silently deleted.

Where events are recorded:

| Event | Trigger |
|---|---|
| `online_payment_received` | `confirmOnlinePayment` (the single verification funnel) |
| `cod_payment_collected` | Order marked delivered with `paymentMethod: cod` |
| `online_refund_initiated` | Product-received auto refund, pre-dispatch cancellation refund |
| `online_refund_completed` | Gateway-confirmed refund success (webhook or reconciliation) |
| `cash_refund_completed` | Admin cash-refund confirmation |

## Admin APIs

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/admin/finance-summary` | Gross order value, confirmed sales, online/COD collected, COD outstanding, cancelled/returned orders, pending/successful/cash/failed refunds, net collected revenue. Supports `range` presets and custom `from`/`to` (IST). |
| GET | `/api/admin/finance/ledger` | Paginated, filterable ledger view (`type`, `orderNumber`, date range). |
| GET | `/api/admin/reports/export` | CSV / Excel / PDF reports (see below). |

The Flutter **Finance page** and the website **Finance tab** render these
metrics; the old delivered-revenue card remains for continuity.

## Report export

`GET /api/admin/reports/export?type=refunds|collections|net-collection|pending-refunds|completed-refunds&format=csv|xls|pdf`
plus optional `range`/`from`/`to` (admin JWT required).

- **CSV** — UTF-8 BOM, CRLF, Indian currency strings (`Rs. 13,500.00`).
- **Excel** — SpreadsheetML `.xls`, opens natively in Excel/LibreOffice.
- **PDF** — branded single-page summary (Shiv Special Namkeen header).

Security: every cell is sanitised against spreadsheet **formula injection**
(`=`, `+`, `-`, `@` prefixes get a leading apostrophe), exports are restricted
to authorised admins, and every export is logged to the payment audit trail
(`action: report_export` with actor, type, format and row count).
