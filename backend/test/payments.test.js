import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.CASHFREE_WEBHOOK_SECRET = 'test-webhook-secret';

const { app } = await import('../src/app.js');
const { parseAmountToPaise, confirmOnlinePayment, verifyAndReleasePending } = await import('../src/payments/verification-service.js');
const { requestGatewayRefund, refreshRefundStatus } = await import('../src/payments/refunds.js');
const { verifyCashfreeSignature } = await import('../src/payments/webhook.js');
const { CashfreeError, createCashfreeClient } = await import('../src/payments/cashfree-client.js');
const { runReconciliationCycle } = await import('../src/payments/reconciliation.js');
const { Order, User, AppSetting, ScratchCoupon, Product, Notification, FinancialTransaction } = await import('../src/models.js');
const { PaymentTransaction, RefundTransaction, WebhookEvent, PaymentAudit, ReconciliationLock } = await import('../src/payments/models.js');

// ---------------------------------------------------------------------------
// Test doubles: mongoose model statics are monkey-patched so no database is
// required (same pattern as deletion-and-support.test.js).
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
const noopAsync = async () => ({});
function patchDefaults() {
  patch(Order, 'findOne', async () => null);
  patch(Order, 'findOneAndUpdate', async () => null);
  patch(Order, 'findOneAndDelete', async () => null);
  patch(Order, 'find', () => queryMock([]));
  patch(Order, 'findById', async () => null);
  patch(Order, 'updateOne', noopAsync);
  patch(Product, 'updateOne', noopAsync);
  patch(ScratchCoupon, 'updateOne', noopAsync);
  patch(ScratchCoupon, 'findOne', async () => null);
  patch(AppSetting, 'findOne', async () => null);
  patch(User, 'find', () => queryMock([]));
  patch(User, 'findById', async () => null);
  patch(User, 'updateOne', noopAsync);
  patch(PaymentTransaction, 'findOne', async () => null);
  patch(PaymentTransaction, 'create', noopAsync);
  patch(PaymentTransaction, 'updateOne', noopAsync);
  patch(PaymentTransaction, 'find', () => queryMock([]));
  patch(PaymentTransaction, 'findById', async () => null);
  patch(RefundTransaction, 'findOne', async () => null);
  patch(RefundTransaction, 'find', () => queryMock([]));
  patch(RefundTransaction, 'findOneAndUpdate', async () => null);
  patch(RefundTransaction, 'findById', async () => null);
  patch(RefundTransaction, 'updateOne', noopAsync);
  patch(Notification, 'create', noopAsync);
  patch(FinancialTransaction, 'create', noopAsync);
  patch(WebhookEvent, 'create', noopAsync);
  patch(WebhookEvent, 'updateOne', noopAsync);
  patch(WebhookEvent, 'find', () => queryMock([]));
  patch(WebhookEvent, 'findOne', async () => null);
  patch(WebhookEvent, 'countDocuments', async () => 0);
  patch(PaymentAudit, 'create', noopAsync);
  patch(ReconciliationLock, 'findOneAndUpdate', async () => null);
  patch(ReconciliationLock, 'updateOne', noopAsync);
}


// Mongoose query-chain mock: findOne(...).sort(...).lean() resolves to value.
function queryMock(value) {
  const promise = Promise.resolve(value);
  promise.sort = () => promise;
  promise.lean = () => promise;
  promise.limit = () => promise;
  promise.select = () => promise;
  return promise;
}

function recording(store, impl) {
  return async (...args) => { store.push(args); return impl ? impl(...args) : {}; };
}

const paidGatewayOrder = { order_status: 'PAID', order_amount: '499.00', order_currency: 'INR' };
const pendingOrder = { _id: 'order-id-1', orderNo: 'SHIV-2026-1', retailer: 'retailer-1', paymentMethod: 'upi', status: 'payment_pending', totalPaise: 49900, items: [{ product: 'p1', conversionUnits: 1, quantity: 2 }], couponCode: null };
function stubClient(getOrderImpl, extras = {}) {
  const calls = { createRefund: 0, request: 0 };
  return {
    calls,
    getOrder: getOrderImpl,
    createOrder: async () => ({ payment_session_id: 'sess-1' }),
    createRefund: async () => { calls.createRefund++; return { cf_refund_id: 'cf-refund-1' }; },
    getRefund: async () => { calls.request++; return { refund_status: 'PENDING' }; },
    request: async () => { calls.request++; throw new CashfreeError('no payments', { status: 404, kind: 'not-found' }); },
    ...extras,
  };
}

test('parseAmountToPaise converts gateway decimals to exact integer paise', () => {
  assert.equal(parseAmountToPaise('499.00'), 49900);
  assert.equal(parseAmountToPaise('499.5'), 49950);
  assert.equal(parseAmountToPaise('0.05'), 5);
  assert.equal(parseAmountToPaise(499), 49900);
  assert.equal(parseAmountToPaise('-1'), null);
  assert.equal(parseAmountToPaise('abc'), null);
  assert.equal(parseAmountToPaise('1.999'), null);
  assert.equal(parseAmountToPaise(''), null);
  assert.equal(parseAmountToPaise(null), null);
});

test('webhook signatures are HMAC-SHA256 of timestamp + raw body with replay window', () => {
  const secret = 'test-webhook-secret';
  const raw = Buffer.from('{"type":"PAYMENT_SUCCESS"}');
  // Official Cashfree x-webhook-timestamp: 13-digit millisecond epoch.
  const ts = Date.now();
  const signature = createHmac('sha256', secret).update(`${ts}${raw}`).digest('base64');
  assert.equal(verifyCashfreeSignature(raw, signature, String(ts), secret), true);
  assert.equal(verifyCashfreeSignature(raw, 'bad-signature', String(ts), secret), false);
  assert.equal(verifyCashfreeSignature(raw, signature, String(ts), 'wrong-secret'), false);
  // Replay outside the accepted window must be rejected.
  assert.equal(verifyCashfreeSignature(raw, signature, String(ts - 3600_000), secret), false);
  // A legacy seconds-based timestamp no longer passes the millisecond window check.
  assert.equal(verifyCashfreeSignature(raw, signature, String(Math.floor(ts / 1000)), secret), false);
  assert.equal(verifyCashfreeSignature(null, signature, String(ts), secret), false);
});

test('confirmOnlinePayment verifies amount, currency and confirms exactly once', async () => {
  patchDefaults();
  try {
    const txUpdates = [];
    const orderUpdates = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder }));
    patch(Order, 'findOneAndUpdate', recording(orderUpdates, async () => ({ ...pendingOrder, status: 'confirmed' })));
    patch(PaymentTransaction, 'updateOne', recording(txUpdates));
    const client = stubClient(async () => ({ ...paidGatewayOrder }));
    client.request = async () => [{cf_payment_id:'12376123',payment_status:'SUCCESS',payment_amount:499,payment_currency:'INR'}];

    const result = await confirmOnlinePayment({ orderId: 'order-id-1', source: 'verify', client });
    assert.equal(result.status, 'confirmed');
    assert.equal(result.scratchCoupon, null);
    // Exactly one atomic payment_pending -> confirmed transition.
    assert.equal(orderUpdates.length, 1);
    assert.equal(orderUpdates[0][1].$set.status, 'confirmed');
    assert.ok(txUpdates.some(args=>args[1].$set.cashfreePaymentId==='12376123'));
    // Transaction is marked success with reconciliation closed.
    assert.ok(txUpdates.some((args) => args[1].$set.paymentStatus === 'payment_success' && args[1].$set.reconciliationStatus === 'reconciled'));
  } finally { restoreAll(); }
});

test('a repeated confirmation is idempotent and never repeats side effects', async () => {
  patchDefaults();
  try {
    const orderUpdates = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder, status: 'confirmed' }));
    patch(Order, 'findOneAndUpdate', recording(orderUpdates, async () => null));
    const client = stubClient(async () => ({ ...paidGatewayOrder }));

    // Concurrent second caller loses the atomic guard and gets already_confirmed.
    const result = await confirmOnlinePayment({ orderId: 'order-id-1', source: 'webhook', client });
    assert.equal(result.status, 'already_confirmed');
    assert.equal(result.order.status, 'confirmed');
    assert.equal(orderUpdates.length, 0);
  } finally { restoreAll(); }
});

test('amount or currency mismatch flags the transaction for manual review', async () => {
  patchDefaults();
  try {
    const txUpdates = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder }));
    patch(PaymentTransaction, 'updateOne', recording(txUpdates));
    const client = stubClient(async () => ({ order_status: 'PAID', order_amount: '100.00', order_currency: 'INR' }));
    const result = await confirmOnlinePayment({ orderId: 'order-id-1', source: 'verify', client });
    assert.equal(result.status, 'mismatch');
    assert.ok(txUpdates.some((args) => args[1].$set.reconciliationStatus === 'manual_review'));

    const wrongCurrency = stubClient(async () => ({ order_status: 'PAID', order_amount: '499.00', order_currency: 'USD' }));
    const result2 = await confirmOnlinePayment({ orderId: 'order-id-1', source: 'verify', client: wrongCurrency });
    assert.equal(result2.status, 'mismatch');
  } finally { restoreAll(); }
});

test('gateway timeouts keep the payment pending — never a failure', async () => {
  patchDefaults();
  try {
    const orderUpdates = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder }));
    patch(Order, 'findOneAndUpdate', recording(orderUpdates));
    const client = stubClient(async () => { throw new CashfreeError('Cashfree request timed out', { kind: 'timeout' }); });
    const result = await confirmOnlinePayment({ orderId: 'order-id-1', source: 'verify', client });
    assert.equal(result.status, 'uncertain');
    assert.match(result.message, /do not pay again/i);
    assert.equal(orderUpdates.length, 0);
  } finally { restoreAll(); }
});

test('unpaid gateway orders return not_paid and stay untouched', async () => {
  patchDefaults();
  try {
    const orderUpdates = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder }));
    patch(Order, 'findOneAndUpdate', recording(orderUpdates));
    const client = stubClient(async () => ({ order_status: 'ACTIVE', order_amount: '499.00', order_currency: 'INR' }));
    const result = await confirmOnlinePayment({ orderId: 'order-id-1', source: 'verify', client });
    assert.equal(result.status, 'not_paid');
    assert.equal(result.paymentStatus, 'ACTIVE');
    assert.equal(orderUpdates.length, 0);
  } finally { restoreAll(); }
});

test('terminal payment outcomes release the placeholder, stock and coupon exactly once', async () => {
  patchDefaults();
  try {
    const deletes = [];
    const stockUpdates = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder }));
    patch(Order, 'findOneAndDelete', recording(deletes, async () => ({ ...pendingOrder })));
    patch(Product, 'updateOne', recording(stockUpdates));
    const client = stubClient(async () => ({ order_status: 'EXPIRED', order_amount: '499.00', order_currency: 'INR' }));
    const result = await verifyAndReleasePending({ order: { ...pendingOrder }, source: 'cancel', client });
    assert.equal(result.status, 'expired');
    assert.equal(result.released, true);
    assert.equal(deletes.length, 1);
    // Stock restoration for the single line item happened exactly once.
    assert.equal(stockUpdates.length, 1);
    assert.equal(stockUpdates[0][1].$inc.stockUnits, 2);
  } finally { restoreAll(); }
});

test('a failed payment webhook never downgrades an already confirmed order', async () => {
  patchDefaults();
  let server;
  try {
    const deletes = [];
    patch(Order, 'findOne', async () => ({ ...pendingOrder, status: 'confirmed' }));
    patch(Order, 'findOneAndDelete', recording(deletes));
    patch(WebhookEvent, 'create', async () => ({}));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));

    const raw = JSON.stringify({ type: 'PAYMENT_FAILED', data: { order: { order_id: 'SHIV-2026-1' } } });
    const ts = Date.now(); // 13-digit millisecond timestamp (official Cashfree format)
    const signature = createHmac('sha256', 'test-webhook-secret').update(`${ts}${raw}`).digest('base64');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/webhooks/cashfree`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': String(ts) },
      body: raw,
    });
    assert.equal(response.status, 200);
    assert.equal(deletes.length, 0);
  } finally {
    if (server) server.close();
    restoreAll();
  }
});

test('webhook endpoint rejects invalid signatures and acks duplicates', async () => {
  patchDefaults();
  let server;
  try {
    patch(WebhookEvent, 'create', async () => ({}));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const port = server.address().port;

    // Invalid signature -> 401 without processing.
    const bad = await fetch(`http://127.0.0.1:${port}/api/webhooks/cashfree`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-signature': 'nope', 'x-webhook-timestamp': String(Date.now()) },
      body: JSON.stringify({ type: 'PAYMENT_SUCCESS' }),
    });
    assert.equal(bad.status, 401);

    // Duplicate delivery (unique index hit) -> 200 with duplicate flag.
    patch(WebhookEvent, 'create', async () => { const error = new Error('dup'); error.code = 11000; throw error; });
    const raw = JSON.stringify({ type: 'PAYMENT_SUCCESS', data: { order: { order_id: 'SHIV-2026-9' } } });
    const ts = Date.now(); // 13-digit millisecond timestamp (official Cashfree format)
    const signature = createHmac('sha256', 'test-webhook-secret').update(`${ts}${raw}`).digest('base64');
    const dup = await fetch(`http://127.0.0.1:${port}/api/webhooks/cashfree`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': String(ts) },
      body: raw,
    });
    assert.equal(dup.status, 200);
    assert.equal((await dup.json()).duplicate, true);
  } finally {
    if (server) server.close();
    restoreAll();
  }
});

test('refunds are idempotent per internal refund id', async () => {
  patchDefaults();
  try {
    const client = stubClient(async () => ({ ...paidGatewayOrder }));
    patch(RefundTransaction, 'findOne', async () => ({ internalRefundId: 'RET1', status: 'refund_pending', amountPaise: 49900 }));
    const result = await requestGatewayRefund({ order: { ...pendingOrder, status: 'confirmed' }, internalRefundId: 'RET1', actorId: 'admin-1', client });
    assert.equal(result.status, 'pending');
    assert.equal(client.calls.createRefund, 0);
  } finally { restoreAll(); }
});

test('refunds can never exceed the captured payment amount', async () => {
  patchDefaults();
  try {
    const client = stubClient(async () => ({ ...paidGatewayOrder }));
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', internalOrderId: 'order-id-1', paymentStatus: 'payment_success', amountPaise: 10000 }));
    patch(RefundTransaction, 'findOne', async () => null);
    patch(RefundTransaction, 'findOneAndUpdate', async () => ({ _id: 'r1', internalRefundId: 'RET2', status: 'requested', amountPaise: 10000 }));
    patch(RefundTransaction, 'find', () => queryMock([{ _id: 'old', amountPaise: 10000 }]));
    const result = await requestGatewayRefund({ order: { ...pendingOrder, totalPaise: 10000, status: 'confirmed' }, internalRefundId: 'RET2', amountPaise: 10000, actorId: 'admin-1', client });
    assert.equal(result.status, 'error');
    assert.match(result.reason, /exceeds the captured payment/i);
    assert.equal(client.calls.createRefund, 0);
  } finally { restoreAll(); }
});

test('refunds stay pending after submission and only succeed on gateway confirmation', async () => {
  patchDefaults();
  try {
    const client = stubClient(async () => ({ ...paidGatewayOrder }));
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', internalOrderId: 'order-id-1', paymentStatus: 'payment_success', amountPaise: 49900 }));
    patch(RefundTransaction, 'findOne', async () => null);
    let saved = { _id: 'r1', internalRefundId: 'RET3', orderNumber: 'SHIV-2026-1', status: 'requested', amountPaise: 49900, orderId: 'order-id-1' };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) { saved = { ...saved, ...update.$setOnInsert }; return { ...saved }; }
      return { ...saved, ...(update?.$set || {}) };
    });
    patch(RefundTransaction, 'find', () => queryMock([]));
    const submit = await requestGatewayRefund({ order: { ...pendingOrder, status: 'confirmed' }, internalRefundId: 'RET3', amountPaise: 49900, actorId: 'admin-1', client });
    assert.equal(submit.status, 'pending');
    assert.equal(submit.refund.status, 'refund_pending');
    assert.equal(submit.refund.cashfreeRefundId, 'cf-refund-1');

    // Gateway confirms the refund via the official status payload.
    const refundDoc = { ...saved, status: 'refund_pending', cashfreeRefundId: 'cf-refund-1', amountPaise: 49900, orderId: 'order-id-1', orderNumber: 'SHIV-2026-1' };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => ({ ...refundDoc, ...(update?.$set || {}) }));
    patch(RefundTransaction, 'findById', async () => ({ ...refundDoc }));
    patch(Order, 'updateOne', noopAsync);
    const refreshed = await refreshRefundStatus({
      refundId: { ...refundDoc },
      client: {
        // Official GET /orders/{order_id}/refunds/{refund_id} response shape.
        getRefund: async (orderId, refundId) => {
          assert.equal(orderId, 'SHIV-2026-1');
          assert.equal(refundId, 'RET3');
          return { cf_refund_id: 'cf-refund-1', order_id: 'SHIV-2026-1', refund_id: 'RET3', refund_amount: '499.00', refund_currency: 'INR', refund_status: 'SUCCESS', refund_type: 'REFUND' };
        },
      },
    });
    assert.equal(refreshed.status, 'success');
  } finally { restoreAll(); }
});

test('uncertain refund submissions stay pending and are reconciled, not failed', async () => {
  patchDefaults();
  try {
    const client = stubClient(async () => ({ ...paidGatewayOrder }), {
      createRefund: async () => { throw new CashfreeError('Cashfree request timed out', { kind: 'timeout' }); },
    });
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', internalOrderId: 'order-id-1', paymentStatus: 'payment_success', amountPaise: 49900 }));
    patch(RefundTransaction, 'findOne', async () => null);
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => ({ _id: 'r1', ...(update?.$setOnInsert || {}), ...(update?.$set || {}) }));
    patch(RefundTransaction, 'find', () => queryMock([]));
    const result = await requestGatewayRefund({ order: { ...pendingOrder, status: 'confirmed' }, internalRefundId: 'RET4', amountPaise: 49900, actorId: 'admin-1', client });
    assert.equal(result.status, 'pending');
    assert.equal(result.refund.status, 'refund_pending');
    assert.match(result.refund.failureReason, /submission timeout/);
  } finally { restoreAll(); }
});

test('the reconciliation worker respects the database lease', async () => {
  patchDefaults();
  try {
    patch(ReconciliationLock, 'findOneAndUpdate', async () => null);
    const result = await runReconciliationCycle({ batchSize: 5, client: stubClient(async () => ({ ...paidGatewayOrder })) });
    assert.deepEqual(result, { skipped: 'lease-held' });
  } finally { restoreAll(); }
});

test('the Cashfree client classifies errors and never retries POST requests blindly', async () => {
  let calls = 0;
  const client = createCashfreeClient({
    fetchImpl: async () => { calls++; throw Object.assign(new Error('fetch failed'), {}); },
  });
  await assert.rejects(() => client.createOrder({ order_id: 'x' }), /fetch failed/i);
  assert.equal(calls, 1); // POST: exactly one attempt

  let getCalls = 0;
  const retryClient = createCashfreeClient({
    fetchImpl: async () => {
      getCalls++;
      if (getCalls < 3) throw new Error('network blip');
      return { ok: true, status: 200, text: async () => '{"order_status":"ACTIVE"}' };
    },
  });
  const data = await retryClient.getOrder('SHIV-1');
  assert.equal(data.order_status, 'ACTIVE');
  assert.equal(getCalls, 3); // GET retried with backoff
});
