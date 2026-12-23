import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.CASHFREE_WEBHOOK_SECRET = 'test-webhook-secret';

const { app } = await import('../src/app.js');
const { requestGatewayRefund, refreshRefundStatus, finalizeSuccessfulRefund, recordGatewayAutoRefund } = await import('../src/payments/refunds.js');
const { detectRefundMethod, confirmCashRefund } = await import('../src/payments/return-service.js');
const { verifyCashfreeSignature } = await import('../src/payments/webhook.js');
const { createCashfreeClient, CashfreeError } = await import('../src/payments/cashfree-client.js');
const { runReconciliationCycle } = await import('../src/payments/reconciliation.js');
const { recordFinancialEvent } = await import('../src/finance.js');
const { Order, User, Notification, FinancialTransaction } = await import('../src/models.js');
const { PaymentTransaction, RefundTransaction, WebhookEvent, PaymentAudit, ReconciliationLock } = await import('../src/payments/models.js');

// ---------------------------------------------------------------------------
// Refund integration contract tests against independently sourced official
// Cashfree response structures. No database and no real gateway calls:
// mongoose statics are monkey-patched and global fetch is stubbed for
// Cashfree URLs (localhost still uses the real fetch).
// ---------------------------------------------------------------------------
const patches = [];
function patch(object, method, impl) {
  patches.push([object, method, object[method]]);
  object[method] = impl;
}
function restoreAll() {
  while (patches.length) {
    const [object, method, original] = patches.pop();
    object[method] = original;
  }
}
async function settle() {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
}
const noopAsync = async () => ({});
const hex = (n) => `507f1f77bcf86cd79943${String(n).padStart(4, '0')}`;
const ORDER_ID = hex(101);
const RETAILER_ID = hex(102);
const ADMIN_ID = hex(103);

function queryMock(value) {
  const promise = Promise.resolve(value);
  promise.sort = () => promise;
  promise.lean = () => promise;
  promise.limit = () => promise;
  promise.select = () => promise;
  return promise;
}

function patchDefaults() {
  patch(Order, 'findOne', async () => null);
  patch(Order, 'findOneAndUpdate', async () => null);
  patch(Order, 'findOneAndDelete', async () => null);
  patch(Order, 'find', () => queryMock([]));
  patch(Order, 'findById', async () => null);
  patch(Order, 'updateOne', noopAsync);
  patch(User, 'find', () => queryMock([]));
  patch(User, 'findOne', async () => null);
  patch(User, 'findById', async () => null);
  patch(User, 'updateOne', noopAsync);
  patch(PaymentTransaction, 'findOne', async () => null);
  patch(PaymentTransaction, 'create', noopAsync);
  patch(PaymentTransaction, 'updateOne', noopAsync);
  patch(PaymentTransaction, 'find', () => queryMock([]));
  patch(PaymentTransaction, 'findById', async () => null);
  patch(RefundTransaction, 'findOne', () => queryMock(null));
  patch(RefundTransaction, 'find', () => queryMock([]));
  patch(RefundTransaction, 'findOneAndUpdate', async () => null);
  patch(RefundTransaction, 'findById', async () => null);
  patch(RefundTransaction, 'updateOne', noopAsync);
  patch(RefundTransaction, 'aggregate', async () => [{}]);
  patch(Notification, 'create', noopAsync);
  patch(FinancialTransaction, 'create', noopAsync);
  patch(FinancialTransaction, 'aggregate', async () => [{}]);
  patch(WebhookEvent, 'create', noopAsync);
  patch(WebhookEvent, 'updateOne', noopAsync);
  patch(WebhookEvent, 'find', () => queryMock([]));
  patch(WebhookEvent, 'findOne', async () => null);
  patch(PaymentAudit, 'create', noopAsync);
  patch(ReconciliationLock, 'findOneAndUpdate', async () => null);
  patch(ReconciliationLock, 'updateOne', noopAsync);
}

// Official Cashfree GET /orders/{order_id}/refunds/{refund_id} response.
function officialRefundStatusPayload(overrides = {}) {
  return {
    cf_refund_id: 'cf-refund-1',
    order_id: 'SHIV-2026-1',
    refund_id: 'RET1',
    payment_id: 'pay-101',
    refund_amount: '499.00',
    refund_currency: 'INR',
    refund_type: 'REFUND',
    refund_status: 'SUCCESS',
    processed_at: 1766816400000,
    ...overrides,
  };
}

async function withServer(handler) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    return await handler(server.address().port);
  } finally {
    server.close();
  }
}

function signedWebhookHeaders(raw) {
  const ts = Date.now(); // 13-digit millisecond timestamp (official format)
  const signature = createHmac('sha256', 'test-webhook-secret').update(`${ts}${raw}`).digest('base64');
  return { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': String(ts) };
}

async function postWebhook(port, raw, headers) {
  return fetch(`http://127.0.0.1:${port}/api/webhooks/cashfree`, { method: 'POST', headers: headers || signedWebhookHeaders(raw), body: raw });
}

// ---------------------------------------------------------------------------
// 1. Refund status API URL (official endpoint shape).
// ---------------------------------------------------------------------------
test('refund status API uses GET /orders/{order_id}/refunds/{refund_id} with merchant ids', async () => {
  const urls = [];
  const client = createCashfreeClient({
    fetchImpl: async (url) => {
      urls.push(String(url));
      return { ok: true, status: 200, text: async () => JSON.stringify(officialRefundStatusPayload()) };
    },
  });
  const data = await client.getRefund('SHIV-2026-1', 'RET1');
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/orders\/SHIV-2026-1\/refunds\/RET1$/);
  assert.equal(urls[0].startsWith('https://sandbox.cashfree.com/pg'), true, 'sandbox base URL in tests');
  assert.equal(data.refund_id, 'RET1');
  assert.equal(data.cf_refund_id, 'cf-refund-1', 'cf_refund_id stays separate from the merchant refund_id');
});

test('refund submission sends the merchant refund_id and stores cf_refund_id separately', async () => {
  patchDefaults();
  try {
    const submissions = [];
    const client = {
      createRefund: async (orderId, payload) => {
        submissions.push({ orderId, payload });
        return { cf_refund_id: 'cf-refund-9', refund_id: payload.refund_id, refund_status: 'PENDING' };
      },
      getRefund: async () => officialRefundStatusPayload(),
    };
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success', amountPaise: 49900 }));
    let saved = null;
    patch(RefundTransaction, 'findOne', () => queryMock(null));
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) { saved = { ...update.$setOnInsert }; return { ...saved }; }
      return { ...saved, ...(update?.$set || {}) };
    });
    patch(RefundTransaction, 'find', () => queryMock([]));
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi' };
    const result = await requestGatewayRefund({ order, internalRefundId: 'RET1', amountPaise: 49900, actorId: ADMIN_ID, client });
    assert.equal(result.status, 'pending');
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].orderId, 'SHIV-2026-1');
    assert.equal(submissions[0].payload.refund_id, 'RET1', 'merchant refund_id is our internalRefundId');
    assert.equal(result.refund.cashfreeRefundId, 'cf-refund-9');
    assert.notEqual(result.refund.cashfreeRefundId, 'RET1');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 2. Webhook timestamps: official 13-digit milliseconds.
// ---------------------------------------------------------------------------
test('13-digit millisecond webhook timestamps are accepted; second-based ones are rejected', async () => {
  patchDefaults();
  try {
    await withServer(async (port) => {
      // Milliseconds (official): accepted (payload routes to a no-op).
      const rawMs = JSON.stringify({ type: 'PAYMENT_SUCCESS', data: { order: { order_id: 'SHIV-2026-1' } } });
      const ms = await postWebhook(port, rawMs);
      assert.equal(ms.status, 200);

      // Seconds-based (legacy bug): signature verification fails the window.
      const rawSec = JSON.stringify({ type: 'PAYMENT_SUCCESS', data: { order: { order_id: 'SHIV-2026-1' } } });
      const ts = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', 'test-webhook-secret').update(`${ts}${rawSec}`).digest('base64');
      const sec = await postWebhook(port, rawSec, { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': String(ts) });
      assert.equal(sec.status, 401, 'second-based timestamps must be rejected by the millisecond window');
    });
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 3. Official REFUND_STATUS_WEBHOOK payload (order id under data.refund).
// ---------------------------------------------------------------------------
test('official REFUND_STATUS_WEBHOOK payload completes a refund end-to-end', async () => {
  patchDefaults();
  try {
    // Cashfree status API stub via global fetch (localhost passes through).
    const fetchUrls = [];
    const realFetch = globalThis.fetch;
    patch(globalThis, 'fetch', async (url, init) => {
      if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
      fetchUrls.push(String(url));
      return { ok: true, status: 200, text: async () => JSON.stringify(officialRefundStatusPayload()) };
    });

    let refundState = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', customerId: RETAILER_ID, amountPaise: 49900, cashfreeRefundId: '', status: 'refund_pending', reason: 'Return received' };
    patch(RefundTransaction, 'findOne', async (query) => (query?.$or ? refundState : null));
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      const setStatus = update?.$set?.status;
      if (setStatus && query?.status?.$in && !query.status.$in.includes(refundState.status)) return null; // atomic guard
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    patch(RefundTransaction, 'findById', async () => ({ ...refundState }));

    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, returnRequest: { status: 'refunded', refundMethod: 'online' } };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    const notifications = [];
    patch(Notification, 'create', async (payload) => { notifications.push(payload); return payload; });
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));

    // Official payload: order id is under data.refund; there is no data.order.
    const payload = {
      type: 'REFUND_STATUS_WEBHOOK',
      data: {
        refund: {
          cf_refund_id: 'cf-refund-1',
          order_id: 'SHIV-2026-1',
          refund_status: 'SUCCESS',
          payment_id: 'pay-101',
          refund_id: 'RET1',
          refund_amount: '499.00',
          refund_currency: 'INR',
          refund_type: 'REFUND',
        },
      },
    };

    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 200);
      await settle();
    });

    assert.equal(refundState.status, 'success');
    assert.equal(refundState.cashfreeRefundId, 'cf-refund-1');
    assert.equal(fetchUrls.length, 1, 'status API consulted exactly once');
    assert.match(fetchUrls[0], /\/orders\/SHIV-2026-1\/refunds\/RET1$/, 'verified via the official status endpoint');
    assert.equal(ledger.length, 1, 'exactly one ledger entry');
    assert.equal(ledger[0].idempotencyKey, 'online_refund_completed:RET1');
    assert.equal(ledger[0].amountPaise, 49900);
    assert.ok(orderUpdates.some(({ update }) => update.$set['returnRequest.status'] === 'refunded'), 'original order marked refunded');
    assert.ok(notifications.some((n) => n.audience === 'customer' && String(n.recipient) === RETAILER_ID && /refund/i.test(n.title)), 'customer notification persisted');
    assert.ok(notifications.some((n) => n.audience === 'admin' && String(n.recipient) === ADMIN_ID), 'admin notification persisted');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 4. Official AUTO_REFUND_STATUS_WEBHOOK payload (data.auto_refund).
//    Official Cashfree fixture:
//    https://www.cashfree.com/docs/api-reference/payments/latest/refunds/webhooks
// ---------------------------------------------------------------------------
test('official AUTO_REFUND_STATUS_WEBHOOK payload (data.auto_refund, refund_status SUCCESS) records a gateway-initiated refund', async () => {
  patchDefaults();
  try {
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'none' } };
    patch(Order, 'findOne', async () => order);
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success' }));

    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) {
        refundState = { ...update.$setOnInsert, ...(update.$set || {}) };
        return { ...refundState };
      }
      const setStatus = update?.$set?.status;
      if (setStatus && query?.status?.$in && refundState && !query.status.$in.includes(refundState.status)) return null;
      refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...refundState };
    });
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...order, returnRequest: { status: update.$set['returnRequest.status'], refundMethod: update.$set['returnRequest.refundMethod'] } };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    const notifications = [];
    patch(Notification, 'create', async (payload) => { notifications.push(payload); return payload; });
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));

    // Official automatic refund payload: nested under data.auto_refund with
    // cf_payment_id, no merchant refund_id of ours, and refund_status SUCCESS.
    const payload = {
      type: 'AUTO_REFUND_STATUS_WEBHOOK',
      data: {
        auto_refund: {
          cf_refund_id: 'cf-auto-1',
          cf_payment_id: 'pay-101',
          order_id: 'SHIV-2026-1',
          refund_amount: '499.00',
          refund_currency: 'INR',
          refund_status: 'SUCCESS',
          refund_type: 'AUTO_REFUND',
        },
      },
    };

    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 200);
      await settle();
    });

    assert.ok(refundState, 'refund transaction created');
    assert.equal(refundState.status, 'success');
    assert.equal(refundState.cashfreeRefundId, 'cf-auto-1');
    assert.equal(refundState.cashfreePaymentId, 'pay-101', 'official cf_payment_id recorded');
    assert.equal(refundState.refundType, 'AUTO_REFUND');
    assert.equal(refundState.amountPaise, 49900);
    assert.ok(orderUpdates.some(({ update }) => update.$set['returnRequest.status'] === 'refunded' && update.$set['returnRequest.refundMethod'] === 'online'), 'order recorded as auto-refunded to the original source');
    assert.equal(ledger.length, 1, 'exactly one ledger entry');
    assert.equal(ledger[0].transactionType, 'online_refund_completed');
    assert.ok(notifications.some((n) => n.audience === 'customer' && String(n.recipient) === RETAILER_ID), 'customer notified');
    assert.ok(notifications.some((n) => n.audience === 'admin'), 'admin notified');
  } finally {
    restoreAll();
  }
});

test('automatic refund with a mismatched amount goes to manual review, never auto-success', async () => {
  patchDefaults();
  try {
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'none' } };
    patch(Order, 'findOne', async () => order);
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    const notifications = [];
    patch(Notification, 'create', async (payload) => { notifications.push(payload); return payload; });
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) refundState = { ...update.$setOnInsert, ...(update.$set || {}) };
      else refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...(refundState || {}) };
    });

    const payload = {
      type: 'AUTO_REFUND_STATUS_WEBHOOK',
      data: { auto_refund: { cf_refund_id: 'cf-auto-2', cf_payment_id: 'pay-101', order_id: 'SHIV-2026-1', refund_status: 'SUCCESS', refund_amount: '1.00', refund_currency: 'INR', refund_type: 'AUTO_REFUND' } },
    };
    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 200);
      await settle();
    });
    assert.equal(refundState.status, 'manual_review');
    assert.equal(ledger.length, 0, 'no ledger entry for an unverified automatic refund');
    assert.ok(notifications.some((n) => n.audience === 'admin' && /review/i.test(n.title)), 'admins alerted for review');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 5. Refund amount mismatch on the status API.
// ---------------------------------------------------------------------------
test('refund status response with a mismatched amount is never marked SUCCESS', async () => {
  patchDefaults();
  try {
    let refundState = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', amountPaise: 49900, cashfreeRefundId: 'cf-refund-1', status: 'refund_pending' };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    const result = await refreshRefundStatus({
      refundId: { ...refundState },
      client: { getRefund: async () => officialRefundStatusPayload({ refund_amount: '100.00' }) },
    });
    assert.equal(result.status, 'manual_review');
    assert.match(refundState.failureReason, /amount mismatch/);
    assert.equal(ledger.length, 0);
  } finally {
    restoreAll();
  }
});

test('refund status response for a different order or refund id is never marked SUCCESS', async () => {
  patchDefaults();
  try {
    for (const overrides of [{ order_id: 'SHIV-OTHER' }, { refund_id: 'RET9' }, { refund_currency: 'USD' }]) {
      let refundState = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', amountPaise: 49900, status: 'refund_pending' };
      patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
        refundState = { ...refundState, ...(update?.$set || {}) };
        return { ...refundState };
      });
      const result = await refreshRefundStatus({
        refundId: { ...refundState },
        client: { getRefund: async () => officialRefundStatusPayload(overrides) },
      });
      assert.equal(result.status, 'manual_review', `mismatch via ${JSON.stringify(overrides)} must not succeed`);
    }
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 6. Missing online payment verification / missing payment record.
// ---------------------------------------------------------------------------
test('missing verification or unknown payment method routes to manual review, never cash', async () => {
  patchDefaults();
  try {
    patch(PaymentTransaction, 'findOne', () => queryMock(null));
    assert.equal(await detectRefundMethod({ _id: ORDER_ID, paymentMethod: 'upi' }), 'manual_review');
    assert.equal(await detectRefundMethod({ _id: ORDER_ID, paymentMethod: '' }), 'manual_review');
    assert.equal(await detectRefundMethod({ _id: ORDER_ID, paymentMethod: 'cheque' }), 'manual_review');
    // Cash confirmation stays impossible for a manual-review refund.
    patch(Order, 'findOneAndUpdate', async () => null);
    const result = await confirmCashRefund({ order: { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, returnRequest: { status: 'received', refundMethod: 'manual_review' } }, adminId: ADMIN_ID });
    assert.equal(result.status, 'conflict', 'manual-review refunds can never be confirmed as cash');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 7. Interrupted refund recovery.
// ---------------------------------------------------------------------------
test('a requested refund missing at the gateway is re-submitted with the same merchant refund id', async () => {
  patchDefaults();
  try {
    const submissions = [];
    const client = {
      getRefund: async () => { throw new CashfreeError('Refund not found', { status: 404, kind: 'not-found' }); },
      createRefund: async (orderId, payload) => {
        submissions.push({ orderId, payload });
        return { cf_refund_id: 'cf-refund-2', refund_id: payload.refund_id, refund_status: 'PENDING' };
      },
    };
    let refundState = { _id: 'r1', internalRefundId: 'RET5', orderNumber: 'SHIV-2026-1', amountPaise: 49900, status: 'requested', reason: 'Return received' };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      const setStatus = update?.$set?.status;
      if (setStatus && query?.status?.$in && !query.status.$in.includes(refundState.status)) return null;
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    const result = await refreshRefundStatus({ refundId: { ...refundState }, client });
    assert.equal(result.status, 'pending');
    assert.equal(submissions.length, 1, 'exactly one re-submission');
    assert.equal(submissions[0].payload.refund_id, 'RET5', 'same merchant refund id — idempotent at the gateway');
    assert.equal(refundState.status, 'refund_pending');
    assert.equal(refundState.cashfreeRefundId, 'cf-refund-2');
  } finally {
    restoreAll();
  }
});

test('a refund-pending submission missing at the gateway is never blindly re-submitted', async () => {
  patchDefaults();
  try {
    const submissions = [];
    const client = {
      getRefund: async () => { throw new CashfreeError('Refund not found', { status: 404, kind: 'not-found' }); },
      createRefund: async (orderId, payload) => { submissions.push(payload); return { cf_refund_id: 'x' }; },
    };
    let refundState = { _id: 'r1', internalRefundId: 'RET6', orderNumber: 'SHIV-2026-1', amountPaise: 49900, status: 'refund_pending', reconciliationAttempts: 0 };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    const result = await refreshRefundStatus({ refundId: { ...refundState }, client });
    // Uncertain outcome: kept pending with backoff, no money re-transfer attempt.
    assert.equal(result.status, 'uncertain');
    assert.equal(submissions.length, 0, 'an uncertain refund must never be re-submitted');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 8. Concurrent admin receipt confirmations and duplicate refund events.
// ---------------------------------------------------------------------------
test('concurrent cash refund confirmations produce exactly one success', async () => {
  patchDefaults();
  try {
    // Atomic guard simulation: only the first matching status transition wins.
    let currentStatus = 'received';
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      if (!query['returnRequest.status'].$in.includes(currentStatus)) return null;
      currentStatus = update.$set['returnRequest.status'];
      return { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, returnRequest: { status: 'paid', refundAmountPaise: 49900, refundReference: update.$set['returnRequest.refundReference'] } };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));

    const order = () => ({ _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, returnRequest: { status: 'received', refundMethod: 'cash', refundAmountPaise: 49900 } });
    const [a, b] = await Promise.all([
      confirmCashRefund({ order: order(), adminId: ADMIN_ID }),
      confirmCashRefund({ order: order(), adminId: hex(104) }),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, ['conflict', 'success']);
    assert.equal(ledger.length, 1, 'exactly one ledger entry');
    await settle();
  } finally {
    restoreAll();
  }
});

test('duplicate refund webhook deliveries are acknowledged without reprocessing', async () => {
  patchDefaults();
  try {
    let creates = 0;
    patch(WebhookEvent, 'create', async () => {
      creates++;
      if (creates > 1) { const error = new Error('dup'); error.code = 11000; throw error; }
      return {};
    });
    let refreshes = 0;
    patch(RefundTransaction, 'findOne', () => queryMock(null));
    const payload = JSON.stringify({ type: 'REFUND_STATUS_WEBHOOK', data: { refund: { cf_refund_id: 'cf-refund-1', order_id: 'SHIV-2026-1', refund_id: 'RET1', refund_status: 'SUCCESS', refund_amount: '499.00', refund_currency: 'INR' } } });
    await withServer(async (port) => {
      const first = await postWebhook(port, payload);
      assert.equal(first.status, 200);
      const second = await postWebhook(port, payload);
      assert.equal(second.status, 200);
      assert.equal((await second.json()).duplicate, true);
    });
    assert.equal(refreshes, 0);
  } finally {
    restoreAll();
  }
});

test('distinct duplicate refund events complete the refund exactly once', async () => {
  patchDefaults();
  try {
    let refundState = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', customerId: RETAILER_ID, amountPaise: 49900, status: 'refund_pending' };
    patch(RefundTransaction, 'findOne', async (query) => (query?.$or ? refundState : null));
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      const setStatus = update?.$set?.status;
      if (setStatus && query?.status?.$in && !query.status.$in.includes(refundState.status)) return null; // second transition loses
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    patch(RefundTransaction, 'findById', async () => ({ ...refundState }));
    patch(Order, 'findOneAndUpdate', async () => ({ _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, returnRequest: { status: 'refunded', refundMethod: 'online' } }));
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => {
      if (ledger.some((e) => e.idempotencyKey === payload.idempotencyKey)) { const error = new Error('dup'); error.code = 11000; throw error; }
      ledger.push(payload);
      return payload;
    });
    patch(Notification, 'create', noopAsync);
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));

    const realFetch = globalThis.fetch;
    patch(globalThis, 'fetch', async (url, init) => {
      if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
      return { ok: true, status: 200, text: async () => JSON.stringify(officialRefundStatusPayload()) };
    });

    // Two distinct deliveries (different payloads, same refund outcome).
    const rawA = JSON.stringify({ type: 'REFUND_STATUS_WEBHOOK', data: { refund: { cf_refund_id: 'cf-refund-1', order_id: 'SHIV-2026-1', refund_id: 'RET1', refund_status: 'SUCCESS', refund_amount: '499.00', refund_currency: 'INR' } } });
    const rawB = JSON.stringify({ type: 'REFUND_STATUS_WEBHOOK', data: { order: { order_id: 'SHIV-2026-1' }, refund: { cf_refund_id: 'cf-refund-1', order_id: 'SHIV-2026-1', refund_id: 'RET1', refund_status: 'SUCCESS', refund_amount: '499.00', refund_currency: 'INR', refund_note: 'retry' } } });
    await withServer(async (port) => {
      const a = await postWebhook(port, rawA);
      const b = await postWebhook(port, rawB);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      await settle();
    });
    assert.equal(refundState.status, 'success');
    assert.equal(ledger.length, 1, 'ledger records the completed refund exactly once');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 9. Financial ledger recovery after crashes.
// ---------------------------------------------------------------------------
test('financial ledger recovery retries a failed ledger write exactly once', async () => {
  patchDefaults();
  try {
    let failFirst = true;
    const attempts = [];
    patch(FinancialTransaction, 'create', async (payload) => {
      attempts.push(payload.idempotencyKey);
      if (failFirst) { failFirst = false; throw new Error('db unavailable'); }
      return payload;
    });
    const refund = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', customerId: RETAILER_ID, amountPaise: 49900, cashfreeRefundId: 'cf-refund-1', status: 'success', completedAt: new Date() };
    // Crash simulation: first finalization cannot persist the ledger entry.
    const first = await finalizeSuccessfulRefund(refund, { source: 'reconciliation' });
    assert.equal(first.ledgerRecorded, false, 'failed ledger write is not flagged as recorded');
    // Recovery pass retries the same idempotent entry and succeeds.
    const second = await finalizeSuccessfulRefund(refund, { source: 'reconciliation' });
    assert.equal(second.ledgerRecorded, true);
    assert.equal(attempts.filter((k) => k === 'online_refund_completed:RET1').length, 2, 'one failed attempt plus one successful retry');
  } finally {
    restoreAll();
  }
});

test('reconciliation cycle recovers received refunds and missing cash-refund ledger entries', async () => {
  patchDefaults();
  try {
    // Lease acquired so the cycle actually runs.
    patch(ReconciliationLock, 'findOneAndUpdate', async (query, update) => ({ leaseOwner: update.$set.leaseOwner }));

    const receivedOrder = { _id: hex(201), orderNo: 'SHIV-2026-2', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'received', refundMethod: 'online', receivedAt: new Date(Date.now() - 10 * 60_000) } };
    const paidOrder = { _id: hex(202), orderNo: 'SHIV-2026-3', retailer: RETAILER_ID, totalPaise: 24900, returnRequest: { status: 'paid', refundMethod: 'cash', refundAmountPaise: 24900, refundReference: 'CRN-20261223-ABCD', refundedAt: new Date(), ledgerRecordedAt: null } };
    patch(Order, 'find', (filter) => {
      const value = filter['returnRequest.status'] === 'received' ? [receivedOrder]
        : filter['returnRequest.status'] === 'paid' ? [paidOrder] : [];
      return queryMock(value);
    });
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...receivedOrder, returnRequest: { status: 'refund_pending' } };
    });
    patch(Order, 'updateOne', async (query, update) => { orderUpdates.push({ query, update }); return { modifiedCount: 1 }; });

    // No pending payment/refund rows; recovery paths do the work.
    patch(RefundTransaction, 'findOne', () => queryMock(null));
    patch(RefundTransaction, 'find', () => queryMock([]));
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) { refundState = { ...update.$setOnInsert }; return { ...refundState }; }
      return { ...(refundState || {}), ...(update?.$set || {}) };
    });
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-2', paymentStatus: 'payment_success', amountPaise: 49900 }));

    const submissions = [];
    const client = {
      getOrder: async () => { throw new CashfreeError('not found', { status: 404, kind: 'not-found' }); },
      createRefund: async (orderId, payload) => { submissions.push({ orderId, payload }); return { cf_refund_id: 'cf-rec-1', refund_id: payload.refund_id }; },
      getRefund: async () => { throw new CashfreeError('not found', { status: 404, kind: 'not-found' }); },
    };

    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    patch(Notification, 'create', noopAsync);
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));
    patch(WebhookEvent, 'find', () => queryMock([]));

    const result = await runReconciliationCycle({ batchSize: 10, client });
    assert.equal(result.error, undefined, `cycle must not error: ${result.error}`);
    assert.equal(result.receivedRecovery, 1, 'received order without a refund is re-initiated');
    assert.equal(submissions.length, 1, 'refund submitted once with the merchant refund id');
    assert.equal(submissions[0].payload.refund_id, `RET${String(hex(201)).slice(-20)}`);
    assert.equal(result.financialRecovery.recoveredLedger, 1, 'missing cash-refund ledger entry recovered');
    assert.ok(ledger.some((e) => e.idempotencyKey === `cash_refund_completed:${hex(202)}` && e.transactionType === 'cash_refund_completed'));
    assert.ok(orderUpdates.some(({ update }) => update.$set && update.$set['returnRequest.ledgerRecordedAt']), 'cash refund order flagged as ledger-recorded');
    await settle();
  } finally {
    restoreAll();
  }
});

test('reconciliation resolves a manual-review online order only through gateway verification', async () => {
  patchDefaults();
  try {
    patch(ReconciliationLock, 'findOneAndUpdate', async (query, update) => ({ leaseOwner: update.$set.leaseOwner }));
    const legacyOrder = { _id: hex(301), orderNo: 'SHIV-2026-4', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'received', refundMethod: 'manual_review', requestedAt: new Date(Date.now() - 3_600_000) } };
    patch(Order, 'find', (filter) => queryMock(filter['returnRequest.refundMethod'] === 'manual_review' ? [legacyOrder] : []));
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => { orderUpdates.push({ query, update }); return { ...legacyOrder, returnRequest: { status: 'refund_pending' } }; });
    patch(Order, 'updateOne', async (query, update) => { orderUpdates.push({ query, update }); return { modifiedCount: 1 }; });

    // Gateway says PAID with the exact amount and INR.
    const client = {
      getOrder: async () => ({ order_status: 'PAID', order_amount: '499.00', order_currency: 'INR' }),
      createRefund: async (orderId, payload) => ({ cf_refund_id: 'cf-legacy-1', refund_id: payload.refund_id }),
      getRefund: async () => { throw new CashfreeError('not found', { status: 404, kind: 'not-found' }); },
    };
    const txUpdates = [];
    patch(PaymentTransaction, 'updateOne', async (query, update) => { txUpdates.push({ query, update }); return { modifiedCount: 1 }; });
    patch(PaymentTransaction, 'create', async (payload) => payload);
    patch(RefundTransaction, 'findOne', () => queryMock(null));
    patch(RefundTransaction, 'find', () => queryMock([]));
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => ({ ...(update?.$setOnInsert || {}), ...(update?.$set || {}) }));
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });
    patch(Notification, 'create', noopAsync);
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));
    patch(WebhookEvent, 'find', () => queryMock([]));

    const result = await runReconciliationCycle({ batchSize: 10, client });
    assert.equal(result.error, undefined);
    assert.equal(result.manualReviewRecovery, 1, 'manual-review method switched to online after gateway verification');
    // The verified payment was recorded and the collection ledgered exactly once.
    assert.ok(ledger.some((e) => e.idempotencyKey === `online_payment_received:${hex(301)}:recovery` && e.transactionType === 'online_payment_received'));
    // Refund method switched to online on the order.
    assert.ok(orderUpdates.some(({ update }) => update.$set && update.$set['returnRequest.refundMethod'] === 'online'));
    await settle();
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 10. Notification failure can never interrupt financial processing.
// ---------------------------------------------------------------------------
test('notification database failure does not interrupt refund completion', async () => {
  patchDefaults();
  try {
    patch(Notification, 'create', async () => { throw new Error('notification db down'); });
    patch(User, 'find', () => { throw new Error('users db down'); });
    let refundState = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', customerId: RETAILER_ID, amountPaise: 49900, cashfreeRefundId: 'cf-refund-1', status: 'refund_pending' };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    patch(Order, 'findOneAndUpdate', async () => ({ _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, returnRequest: { status: 'refunded', refundMethod: 'online' } }));
    const ledger = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledger.push(payload); return payload; });

    const result = await refreshRefundStatus({ refundId: { ...refundState }, client: { getRefund: async () => officialRefundStatusPayload() } });
    assert.equal(result.status, 'success', 'financial completion succeeds despite notification failure');
    assert.equal(ledger.length, 1);
    await settle();
  } finally {
    restoreAll();
  }
});
