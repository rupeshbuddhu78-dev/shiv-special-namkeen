import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.CASHFREE_WEBHOOK_SECRET = 'test-webhook-secret';

const { app } = await import('../src/app.js');
const { refreshRefundStatus, recordGatewayAutoRefund } = await import('../src/payments/refunds.js');
const { confirmCashRefund } = await import('../src/payments/return-service.js');
const { runReconciliationCycle } = await import('../src/payments/reconciliation.js');
const { token } = await import('../src/auth.js');
const { CashfreeError } = await import('../src/payments/cashfree-client.js');
const { Order, User, Notification, FinancialTransaction, Product, ScratchCoupon, AppSetting } = await import('../src/models.js');
const { PaymentTransaction, RefundTransaction, WebhookEvent, PaymentAudit, ReconciliationLock } = await import('../src/payments/models.js');

// ---------------------------------------------------------------------------
// Official Cashfree webhook event names, auto refund payload structure
// (data.auto_refund), real failed-webhook recovery, duplicate delivery after
// processing failure, interrupted cancellation refund recovery, COD cash
// collection confirmation, strict financial verification (missing currency)
// and duplicate financial event prevention.
//
// Official references:
//   https://www.cashfree.com/docs/api-reference/payments/latest/payments/webhooks
//   https://www.cashfree.com/docs/api-reference/payments/latest/refunds/webhooks
//   https://www.cashfree.com/docs/api-reference/payments/latest/refunds/get
// No database and no real gateway calls: mongoose statics are monkey-patched
// and global fetch is stubbed for Cashfree URLs (localhost passes through).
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
const DELIVERY_ID = hex(104);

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
  patch(Product, 'updateOne', noopAsync);
  patch(ScratchCoupon, 'updateOne', noopAsync);
  patch(ScratchCoupon, 'findOne', async () => null);
  patch(AppSetting, 'findOne', async () => null);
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
  patch(RefundTransaction, 'aggregate', async () => [{}]);
  patch(Notification, 'create', noopAsync);
  patch(FinancialTransaction, 'create', noopAsync);
  patch(FinancialTransaction, 'findOne', async () => null);
  patch(FinancialTransaction, 'aggregate', async () => [{}]);
  patch(WebhookEvent, 'create', noopAsync);
  patch(WebhookEvent, 'updateOne', noopAsync);
  patch(WebhookEvent, 'find', () => queryMock([]));
  patch(WebhookEvent, 'findOne', async () => null);
  patch(PaymentAudit, 'create', noopAsync);
  patch(ReconciliationLock, 'findOneAndUpdate', async () => null);
  patch(ReconciliationLock, 'updateOne', noopAsync);
}

const pendingOrder = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, paymentMethod: 'upi', status: 'payment_pending', totalPaise: 49900, items: [], couponCode: null, statusHistory: [] };

// Official PAYMENT_SUCCESS_WEBHOOK payload fixture.
function officialPaymentSuccessPayload() {
  return {
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: {
      order: { order_id: 'SHIV-2026-1', order_amount: '499.00', order_currency: 'INR', order_status: 'PAID' },
      payment: { cf_payment_id: 'pay-201', payment_id: 'pay-201', payment_status: 'SUCCESS', payment_currency: 'INR' },
    },
  };
}

// Official AUTO_REFUND_STATUS_WEBHOOK payload fixture (data.auto_refund).
function officialAutoRefundPayload(overrides = {}) {
  return {
    type: 'AUTO_REFUND_STATUS_WEBHOOK',
    data: {
      auto_refund: {
        cf_refund_id: 'cf-auto-1',
        cf_payment_id: 'pay-201',
        order_id: 'SHIV-2026-1',
        refund_amount: '499.00',
        refund_currency: 'INR',
        refund_status: 'SUCCESS',
        refund_type: 'AUTO_REFUND',
        ...overrides,
      },
    },
  };
}

// Official GET /orders/{order_id}/refunds/{refund_id} response.
function officialRefundStatusPayload(overrides = {}) {
  return {
    cf_refund_id: 'cf-refund-1',
    order_id: 'SHIV-2026-1',
    refund_id: 'RET1',
    payment_id: 'pay-201',
    refund_amount: '499.00',
    refund_currency: 'INR',
    refund_type: 'REFUND',
    refund_status: 'SUCCESS',
    processed_at: 1766816400000,
    ...overrides,
  };
}

// Stubs global fetch for Cashfree URLs: GET /orders/{id} -> PAID order,
// GET /orders/{id}/payments -> single successful payment.
function stubGatewayFetch({ orderStatus = 'PAID' } = {}) {
  const realFetch = globalThis.fetch;
  patch(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
    if (/\/payments$/.test(String(url))) {
      return { ok: true, status: 200, text: async () => JSON.stringify([{ payment_id: 'pay-201', cf_payment_id: 'pay-201', payment_status: 'SUCCESS' }]) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ order_status: orderStatus, order_amount: '499.00', order_currency: 'INR' }) };
  });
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
  const ts = Date.now();
  const signature = createHmac('sha256', 'test-webhook-secret').update(`${ts}${raw}`).digest('base64');
  return { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': String(ts) };
}

async function postWebhook(port, raw, headers) {
  return fetch(`http://127.0.0.1:${port}/api/webhooks/cashfree`, { method: 'POST', headers: headers || signedWebhookHeaders(raw), body: raw });
}

function reconciliationClient({ getOrder, getRefund, createRefund } = {}) {
  return {
    getOrder: getOrder || (async () => ({ order_status: 'PAID', order_amount: '499.00', order_currency: 'INR' })),
    getRefund: getRefund || (async () => { throw new CashfreeError('Refund not found', { status: 404, kind: 'not-found' }); }),
    createRefund: createRefund || (async (orderId, payload) => ({ cf_refund_id: 'cf-rec-1', refund_id: payload.refund_id })),
    request: async () => { throw new CashfreeError('no payments', { status: 404, kind: 'not-found' }); },
  };
}

function acquireLease() {
  patch(ReconciliationLock, 'findOneAndUpdate', async (query, update) => ({ leaseOwner: update.$set.leaseOwner }));
}

// ---------------------------------------------------------------------------
// 1. Official payment webhook event names.
// ---------------------------------------------------------------------------
test('official PAYMENT_SUCCESS_WEBHOOK event name confirms the payment end-to-end', async () => {
  patchDefaults();
  try {
    stubGatewayFetch();
    patch(Order, 'findOne', async (q) => (q?.orderNo ? { ...pendingOrder } : null));
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...pendingOrder, status: 'confirmed', statusHistory: [] };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(officialPaymentSuccessPayload()));
      assert.equal(response.status, 200);
      await settle();
    });

    assert.equal(orderUpdates.length, 1, 'order confirmed exactly once');
    assert.equal(orderUpdates[0].update.$set.status, 'confirmed');
    assert.ok(ledger.some((e) => e.transactionType === 'online_payment_received' && e.amountPaise === 49900), 'verified collection ledgered');
  } finally {
    restoreAll();
  }
});

test('official PAYMENT_FAILED_WEBHOOK releases a still-pending order', async () => {
  patchDefaults();
  try {
    stubGatewayFetch({ orderStatus: 'FAILED' });
    // Both the orderNo lookup and the internal _id lookup resolve the order.
    patch(Order, 'findOne', async (q) => ((q?.orderNo || q?._id) ? { ...pendingOrder } : null));
    const deletes = [];
    patch(Order, 'findOneAndDelete', async (query) => { deletes.push(query); return { ...pendingOrder }; });
    const payload = { type: 'PAYMENT_FAILED_WEBHOOK', data: { order: { order_id: 'SHIV-2026-1', order_status: 'FAILED' }, payment: { cf_payment_id: 'pay-201', payment_status: 'FAILED' } } };
    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 200);
      await settle();
    });
    assert.equal(deletes.length, 1, 'pending placeholder released exactly once');
  } finally {
    restoreAll();
  }
});

test('official PAYMENT_USER_DROPPED_WEBHOOK never downgrades a paid or pending order', async () => {
  patchDefaults();
  try {
    stubGatewayFetch({ orderStatus: 'ACTIVE' });
    patch(Order, 'findOne', async (q) => (q?.orderNo ? { ...pendingOrder } : null));
    const deletes = [];
    patch(Order, 'findOneAndDelete', async (query) => { deletes.push(query); return { ...pendingOrder }; });
    const payload = { type: 'PAYMENT_USER_DROPPED_WEBHOOK', data: { order: { order_id: 'SHIV-2026-1', order_status: 'ACTIVE' }, payment: { cf_payment_id: 'pay-201', payment_status: 'USER_DROPPED' } } };
    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 200);
      await settle();
    });
    assert.equal(deletes.length, 0, 'an uncertain/active gateway order is never released by a dropped-payment webhook');
  } finally {
    restoreAll();
  }
});

test('a supported payment webhook without an order id is not silently acknowledged', async () => {
  patchDefaults();
  try {
    const eventUpdates = [];
    patch(WebhookEvent, 'updateOne', async (query, update) => { eventUpdates.push({ query, update }); return { modifiedCount: 1 }; });
    const payload = { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { payment: { payment_id: 'pay-201' } } };
    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 500, 'unprocessable supported events must fail so Cashfree retries');
      await settle();
    });
    assert.ok(eventUpdates.some(({ update }) => update.$set?.processingStatus === 'failed' && update.$set?.nextRetryAt !== null), 'event durably marked failed for recovery');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 2. Official AUTO_REFUND_STATUS_WEBHOOK: data.auto_refund with SUCCESS.
// ---------------------------------------------------------------------------
test('data.auto_refund with refund_status SUCCESS is processed (direct call, official fixture)', async () => {
  patchDefaults();
  try {
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'none' } };
    patch(Order, 'findOne', async () => order);
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success' }));
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) refundState = { ...update.$setOnInsert, ...(update?.$set || {}) };
      else refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...(refundState || {}) };
    });
    patch(Order, 'findOneAndUpdate', async (query, update) => ({ ...order, returnRequest: { status: update.$set['returnRequest.status'] } }));
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    const result = await recordGatewayAutoRefund({ payload: officialAutoRefundPayload().data, source: 'webhook' });
    assert.equal(result.status, 'success');
    assert.equal(refundState.status, 'success');
    assert.equal(refundState.cashfreeRefundId, 'cf-auto-1');
    assert.equal(refundState.cashfreePaymentId, 'pay-201');
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].transactionType, 'online_refund_completed');
  } finally {
    restoreAll();
  }
});

test('an auto refund payload under data.refund (legacy) is still accepted', async () => {
  patchDefaults();
  try {
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'none' } };
    patch(Order, 'findOne', async () => order);
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success' }));
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) refundState = { ...update.$setOnInsert, ...(update?.$set || {}) };
      else refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...(refundState || {}) };
    });
    patch(Order, 'findOneAndUpdate', async (query, update) => ({ ...order, returnRequest: { status: update.$set['returnRequest.status'] } }));
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    const legacyPayload = { refund: { cf_refund_id: 'cf-auto-1', order_id: 'SHIV-2026-1', refund_status: 'AUTO_REFUNDED', refund_amount: '499.00', refund_currency: 'INR' } };
    const result = await recordGatewayAutoRefund({ payload: legacyPayload, source: 'webhook' });
    assert.equal(result.status, 'success');
    assert.equal(ledger.length, 1);
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 3. Real failed webhook recovery (reconciliation worker).
// ---------------------------------------------------------------------------
test('a failed webhook event is re-processed and recovered by the reconciliation worker', async () => {
  patchDefaults();
  try {
    const parsed = officialPaymentSuccessPayload();
    let dbDown = true;
    patch(Order, 'findOne', async (q) => {
      if (dbDown) throw new Error('db unavailable');
      return q?.orderNo ? { ...pendingOrder } : null;
    });
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...pendingOrder, status: 'confirmed', statusHistory: [] };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });
    const eventUpdates = [];
    patch(WebhookEvent, 'updateOne', async (query, update) => { eventUpdates.push({ query, update }); return { modifiedCount: 1 }; });

    // First delivery: processing fails mid-flight.
    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(parsed));
      assert.equal(response.status, 500);
      await settle();
    });
    assert.ok(eventUpdates.some(({ update }) => update.$set?.processingStatus === 'failed' && update.$set?.nextRetryAt !== null), 'durable failed state with retry schedule');
    assert.equal(orderUpdates.length, 0, 'nothing confirmed while processing fails');

    // Recovery: the database is healthy again and the stored payload re-runs.
    dbDown = false;
    acquireLease();
    const failedEvent = {
      _id: 'evt-1', eventId: 'evt-1', type: 'PAYMENT_SUCCESS_WEBHOOK',
      processingStatus: 'failed', processingAttempts: 1,
      nextRetryAt: new Date(Date.now() - 60_000), fullPayload: parsed,
    };
    patch(WebhookEvent, 'find', (filter) => queryMock((filter.processingStatus === 'failed' || filter.$or) ? [failedEvent] : []));

    const result = await runReconciliationCycle({ batchSize: 10, client: reconciliationClient() });
    assert.equal(result.error, undefined, `cycle must not error: ${result.error}`);
    assert.equal(result.webhooks.recovered, 1, 'failed webhook recovered');
    assert.equal(result.webhooks.scheduled, 0);
    assert.equal(orderUpdates.length, 1, 'order confirmed exactly once during recovery');
    assert.ok(eventUpdates.some(({ update }) => update.$set?.processingStatus === 'processed' && update.$set?.nextRetryAt === null), 'event marked processed');
    await settle();
  } finally {
    restoreAll();
  }
});

test('exhausted webhook retries park the event for manual review', async () => {
  patchDefaults();
  try {
    acquireLease();
    const parsed = officialPaymentSuccessPayload();
    const failedEvent = {
      _id: 'evt-2', eventId: 'evt-2', type: 'PAYMENT_SUCCESS_WEBHOOK',
      processingStatus: 'failed', processingAttempts: 5,
      nextRetryAt: new Date(Date.now() - 60_000), fullPayload: parsed,
    };
    patch(WebhookEvent, 'find', (filter) => queryMock((filter.processingStatus === 'failed' || filter.$or) ? [failedEvent] : []));
    const eventUpdates = [];
    patch(WebhookEvent, 'updateOne', async (query, update) => { eventUpdates.push({ query, update }); return { modifiedCount: 1 }; });
    const audits = [];
    patch(PaymentAudit, 'create', async (entry) => { audits.push(entry); return entry; });
    patch(Order, 'findOne', async () => { throw new Error('still broken'); });

    const result = await runReconciliationCycle({ batchSize: 10, client: reconciliationClient() });
    assert.equal(result.error, undefined);
    assert.equal(result.webhooks.manualReview, 1, 'bounded retries end in manual review');
    assert.equal(result.webhooks.recovered, 0);
    assert.ok(eventUpdates.some(({ update }) => update.$set?.processingStatus === 'manual_review' && update.$set?.nextRetryAt === null));
    assert.ok(audits.some((a) => a.action === 'webhook_manual_review'));
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 4. Duplicate delivery after a processing failure.
// ---------------------------------------------------------------------------
test('a duplicate delivery of a failed event is reprocessed; a processed event never is', async () => {
  patchDefaults();
  try {
    stubGatewayFetch();
    const raw = JSON.stringify(officialPaymentSuccessPayload());
    let dbDown = true;
    patch(Order, 'findOne', async (q) => {
      if (dbDown) throw new Error('db unavailable');
      return q?.orderNo ? { ...pendingOrder } : null;
    });
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...pendingOrder, status: 'confirmed', statusHistory: [] };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    // Durable event store: unique eventId + mutable processing state.
    const events = new Map();
    patch(WebhookEvent, 'create', async (doc) => {
      if (events.has(doc.eventId)) { const error = new Error('dup'); error.code = 11000; throw error; }
      events.set(doc.eventId, doc);
      return doc;
    });
    patch(WebhookEvent, 'findOne', async ({ eventId }) => events.get(eventId) || null);
    patch(WebhookEvent, 'updateOne', async ({ eventId }, update) => {
      const event = events.get(eventId);
      if (event && update?.$set?.processingStatus) {
        event.processingStatus = update.$set.processingStatus;
        event.processingAttempts = (event.processingAttempts || 0) + (update.$inc?.processingAttempts || 0);
        event.processedAt = update.$set.processedAt || event.processedAt;
      }
      return { modifiedCount: 1 };
    });

    await withServer(async (port) => {
      const first = await postWebhook(port, raw);
      assert.equal(first.status, 500, 'first delivery fails processing');

      dbDown = false;
      // Duplicate delivery of the same raw body: must remain recoverable.
      const second = await postWebhook(port, raw);
      assert.equal(second.status, 200);
      assert.equal((await second.json()).reprocessed, true, 'duplicate of a failed event is reprocessed');

      // Another duplicate: the event already processed successfully.
      const third = await postWebhook(port, raw);
      assert.equal(third.status, 200);
      assert.equal((await third.json()).duplicate, true, 'processed events are never processed twice');
    });

    assert.equal(orderUpdates.length, 1, 'order confirmed exactly once across all deliveries');
    assert.equal(ledger.filter((e) => e.transactionType === 'online_payment_received').length, 1, 'exactly one financial entry');
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 5. Interrupted cancellation refund recovery.
// ---------------------------------------------------------------------------
test('interrupted cancellation refund recovery re-initiates when the gateway never saw the refund', async () => {
  patchDefaults();
  try {
    acquireLease();
    const cancelledOrder = { _id: hex(401), orderNo: 'SHIV-2026-5', retailer: RETAILER_ID, paymentMethod: 'upi', status: 'cancelled', totalPaise: 49900, returnRequest: { status: 'none' }, updatedAt: new Date(Date.now() - 10 * 60_000) };
    patch(Order, 'find', (filter) => queryMock(filter.status === 'cancelled' ? [cancelledOrder] : []));
    // refundCancelledOrder chains .lean() on some findOne queries.
    patch(Order, 'findOne', (q) => {
      if (q?.orderNo) return Promise.resolve({ ...cancelledOrder });
      const p = Promise.resolve(null);
      p.lean = () => p; p.sort = () => p; p.select = () => p;
      return p;
    });
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success', amountPaise: 49900 }));
    patch(RefundTransaction, 'findOne', async () => null);
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) { refundState = { ...update.$setOnInsert, ...(update.$set || {}) }; return { ...refundState }; }
      refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...(refundState || {}) };
    });
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...cancelledOrder, returnRequest: { status: update.$set?.['returnRequest.status'] || 'refund_pending' } };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    const submissions = [];
    const client = reconciliationClient({
      getRefund: async () => { throw new CashfreeError('Refund not found', { status: 404, kind: 'not-found' }); },
      createRefund: async (orderId, payload) => { submissions.push({ orderId, payload }); return { cf_refund_id: 'cf-can-1', refund_id: payload.refund_id }; },
    });

    const result = await runReconciliationCycle({ batchSize: 10, client });
    assert.equal(result.error, undefined, `cycle must not error: ${result.error}`);
    assert.equal(result.cancelledRecovery, 1, 'interrupted cancellation refund re-initiated');
    assert.equal(submissions.length, 1, 'refund submitted exactly once');
    assert.equal(submissions[0].payload.refund_id, `CAN${String(hex(401)).slice(-20)}`, 'deterministic merchant refund id');
    assert.ok(orderUpdates.some(({ update }) => update.$set?.['returnRequest.status'] === 'refund_pending'));
    await settle();
  } finally {
    restoreAll();
  }
});

test('cancellation recovery never re-submits a refund the gateway already holds', async () => {
  patchDefaults();
  try {
    acquireLease();
    const refundId = `CAN${String(hex(402)).slice(-20)}`;
    const cancelledOrder = { _id: hex(402), orderNo: 'SHIV-2026-6', retailer: RETAILER_ID, paymentMethod: 'upi', status: 'cancelled', totalPaise: 49900, returnRequest: { status: 'none' }, updatedAt: new Date(Date.now() - 10 * 60_000) };
    patch(Order, 'find', (filter) => queryMock(filter.status === 'cancelled' ? [cancelledOrder] : []));
    // refundCancelledOrder chains .lean() on some findOne queries.
    patch(Order, 'findOne', (q) => {
      if (q?.orderNo) return Promise.resolve({ ...cancelledOrder });
      const p = Promise.resolve(null);
      p.lean = () => p; p.sort = () => p; p.select = () => p;
      return p;
    });
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success', amountPaise: 49900 }));
    patch(RefundTransaction, 'findOne', async () => null);
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) { refundState = { ...update.$setOnInsert, ...(update.$set || {}) }; return { ...refundState }; }
      const setStatus = update?.$set?.status;
      if (setStatus && query?.status?.$in && refundState && !query.status.$in.includes(refundState.status)) return null;
      refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...refundState };
    });
    patch(RefundTransaction, 'findById', async () => refundState && { ...refundState });
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push({ query, update });
      return { ...cancelledOrder, returnRequest: { status: update.$set?.['returnRequest.status'] || 'refund_pending' } };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    const submissions = [];
    const client = reconciliationClient({
      // The gateway already processed this refund but it was never recorded
      // locally (crash between submission and persistence).
      getRefund: async () => ({ cf_refund_id: 'cf-can-2', order_id: 'SHIV-2026-6', refund_id: refundId, refund_amount: '499.00', refund_currency: 'INR', refund_status: 'SUCCESS' }),
      createRefund: async (orderId, payload) => { submissions.push({ orderId, payload }); return { cf_refund_id: 'cf-can-2' }; },
    });

    const result = await runReconciliationCycle({ batchSize: 10, client });
    assert.equal(result.error, undefined);
    assert.equal(submissions.length, 0, 'no duplicate refund is ever submitted');
    assert.equal(refundState.status, 'success', 'existing gateway refund recorded and completed locally');
    assert.ok(ledger.some((e) => e.transactionType === 'online_refund_completed'), 'completion ledgered');
    await settle();
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 6. COD cash collection confirmation.
// ---------------------------------------------------------------------------
function codOrderState() {
  return { _id: ORDER_ID, orderNo: 'SHIV-2026-10', retailer: RETAILER_ID, deliveryAgent: DELIVERY_ID, paymentMethod: 'cod', status: 'dispatched', totalPaise: 49900, items: [], statusHistory: [], cashCollection: null };
}

function makeOrderDoc(state) {
  const doc = {
    ...state,
    populate: () => Promise.resolve(doc),
    save: async () => {
      state.deliveredAt = doc.deliveredAt;
      state.cashCollection = doc.cashCollection;
      return doc;
    },
  };
  return doc;
}

function patchCodRoutes(orderState, ledger, audits) {
  patch(User, 'findById', async (id) => {
    const role = String(id) === ADMIN_ID ? 'admin' : String(id) === DELIVERY_ID ? 'delivery' : 'retailer';
    return { _id: String(id), role, sessionVersion: 0, accountStatus: 'active', approvalStatus: 'approved', name: 'Actor' };
  });
  patch(Order, 'findById', async () => ({ ...orderState }));
  patch(Order, 'findOne', async () => ({ ...orderState }));
  // Works both awaited directly (cod-collection) and chained with
  // .populate() (status route): synchronous return of a doc-like object.
  patch(Order, 'findOneAndUpdate', (query, update) => {
    Object.assign(orderState, update?.$set || {});
    return makeOrderDoc(orderState);
  });
  patch(Order, 'updateOne', async (query, update) => {
    if (update?.$set?.cashCollection) orderState.cashCollection = update.$set.cashCollection;
    return { modifiedCount: 1 };
  });
  patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });
  patch(PaymentAudit, 'create', async (p) => { audits.push(p); return p; });
}

test('COD delivery with explicit cash collection confirmation records the collector, amount and timestamp', async () => {
  patchDefaults();
  try {
    const orderState = codOrderState();
    const ledger = [];
    const audits = [];
    patchCodRoutes(orderState, ledger, audits);

    await withServer(async (port) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/orders/${ORDER_ID}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token({ _id: ADMIN_ID, role: 'admin', sessionVersion: 0 })}` },
        body: JSON.stringify({ status: 'delivered', cashCollected: true }),
      });
      assert.equal(response.status, 200);
    });

    assert.equal(orderState.cashCollection?.confirmed, true);
    assert.equal(orderState.cashCollection?.confirmedBy, ADMIN_ID, 'collector recorded');
    assert.equal(orderState.cashCollection?.amountPaise, 49900, 'collection amount recorded');
    assert.ok(orderState.cashCollection?.confirmedAt instanceof Date, 'collection timestamp recorded');
    assert.equal(ledger.filter((e) => e.transactionType === 'cod_payment_collected').length, 1, 'cash revenue ledgered exactly once');
  } finally {
    restoreAll();
  }
});

test('COD delivery without a cash collection confirmation records no cash revenue and flags review', async () => {
  patchDefaults();
  try {
    const orderState = codOrderState();
    const ledger = [];
    const audits = [];
    patchCodRoutes(orderState, ledger, audits);

    await withServer(async (port) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/orders/${ORDER_ID}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token({ _id: DELIVERY_ID, role: 'delivery', sessionVersion: 0 })}` },
        body: JSON.stringify({ status: 'delivered' }),
      });
      assert.equal(response.status, 200);
    });

    assert.equal(ledger.length, 0, 'no cash revenue without a confirmed collection');
    assert.equal(orderState.cashCollection?.confirmed, false);
    assert.ok(orderState.cashCollection?.flaggedAt, 'unconfirmed collection flagged');
    assert.ok(audits.some((a) => a.action === 'cod_collection_unconfirmed'), 'audit trail for unconfirmed collection');
  } finally {
    restoreAll();
  }
});

test('the cod-collection endpoint confirms collection after delivery, exactly once', async () => {
  patchDefaults();
  try {
    const orderState = { ...codOrderState(), status: 'delivered', deliveredAt: new Date(Date.now() - 3600_000) };
    const ledger = [];
    const audits = [];
    patchCodRoutes(orderState, ledger, audits);

    await withServer(async (port) => {
      const first = await fetch(`http://127.0.0.1:${port}/api/orders/${ORDER_ID}/cod-collection`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token({ _id: DELIVERY_ID, role: 'delivery', sessionVersion: 0 })}` },
        body: JSON.stringify({}),
      });
      assert.equal(first.status, 200);
      const body = await first.json();
      assert.equal(body.ok, true);
      assert.equal(body.cashCollection.confirmed, true);
      assert.equal(body.cashCollection.amountPaise, 49900);

      // Second confirmation is a no-op: exactly one ledger entry.
      const second = await fetch(`http://127.0.0.1:${port}/api/orders/${ORDER_ID}/cod-collection`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token({ _id: DELIVERY_ID, role: 'delivery', sessionVersion: 0 })}` },
        body: JSON.stringify({}),
      });
      assert.equal(second.status, 200);
      assert.equal((await second.json()).alreadyConfirmed, true);
    });

    assert.equal(ledger.filter((e) => e.transactionType === 'cod_payment_collected').length, 1);
    assert.ok(audits.some((a) => a.action === 'cod_collection_confirmed'));
  } finally {
    restoreAll();
  }
});

test('a COD cash refund requires verified cash collection; legacy ledgered orders stay compatible', async () => {
  patchDefaults();
  try {
    const codOrder = { _id: ORDER_ID, orderNo: 'SHIV-2026-11', retailer: RETAILER_ID, paymentMethod: 'cod', totalPaise: 49900, returnRequest: { status: 'received', refundMethod: 'cash', refundAmountPaise: 49900 } };

    // Unverified: neither a collection confirmation nor a ledger entry.
    const blocked = await confirmCashRefund({ order: { ...codOrder }, adminId: ADMIN_ID });
    assert.equal(blocked.code, 'COD_COLLECTION_UNVERIFIED');
    assert.equal(blocked.status, 'conflict');
    assert.match(blocked.reason, /cash collection/i);

    // Explicit confirmation by the delivery workflow.
    patch(Order, 'findOneAndUpdate', async () => ({ ...codOrder, returnRequest: { status: 'paid' } }));
    const confirmed = await confirmCashRefund({ order: { ...codOrder, cashCollection: { confirmed: true, confirmedBy: DELIVERY_ID, confirmedAt: new Date(), amountPaise: 44900 } }, adminId: ADMIN_ID });
    assert.equal(confirmed.status, 'success');

    // Legacy order (delivered and ledgered before the confirmation field
    // existed): the recorded collection keeps the refund permitted.
    patch(FinancialTransaction, 'findOne', async () => ({ idempotencyKey: `cod_payment_collected:${ORDER_ID}` }));
    const legacy = await confirmCashRefund({ order: { ...codOrder }, adminId: ADMIN_ID });
    assert.equal(legacy.status, 'success');
    await settle();
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 7. Strict financial verification: missing refund currency.
// ---------------------------------------------------------------------------
test('an auto refund with a missing refund_currency is flagged for manual review, never assumed INR', async () => {
  patchDefaults();
  try {
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'none' } };
    patch(Order, 'findOne', async () => order);
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) refundState = { ...update.$setOnInsert, ...(update?.$set || {}) };
      else refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...(refundState || {}) };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });
    const notifications = [];
    patch(Notification, 'create', async (p) => { notifications.push(p); return p; });
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));

    // Official fixture with refund_currency removed.
    const payload = officialAutoRefundPayload();
    delete payload.data.auto_refund.refund_currency;
    await withServer(async (port) => {
      const response = await postWebhook(port, JSON.stringify(payload));
      assert.equal(response.status, 200);
      await settle();
    });

    assert.equal(refundState.status, 'manual_review', 'missing currency never auto-succeeds');
    assert.match(refundState.failureReason, /currency missing/i);
    assert.equal(ledger.length, 0, 'no ledger entry without verified currency');
    assert.ok(notifications.some((n) => n.audience === 'admin' && /review/i.test(n.title)), 'admins alerted');
  } finally {
    restoreAll();
  }
});

test('a merchant refund status response without refund_currency is never marked SUCCESS', async () => {
  patchDefaults();
  try {
    let refundState = { _id: 'r1', internalRefundId: 'RET1', orderId: ORDER_ID, orderNumber: 'SHIV-2026-1', amountPaise: 49900, status: 'refund_pending' };
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      refundState = { ...refundState, ...(update?.$set || {}) };
      return { ...refundState };
    });
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => { ledger.push(p); return p; });

    const payload = officialRefundStatusPayload();
    delete payload.refund_currency;
    const result = await refreshRefundStatus({ refundId: { ...refundState }, client: { getRefund: async () => payload } });
    assert.equal(result.status, 'manual_review');
    assert.match(refundState.failureReason, /refund currency missing/i);
    assert.equal(ledger.length, 0);
  } finally {
    restoreAll();
  }
});

// ---------------------------------------------------------------------------
// 8. Duplicate financial event prevention.
// ---------------------------------------------------------------------------
test('repeated auto refund webhook deliveries never duplicate financial entries', async () => {
  patchDefaults();
  try {
    const order = { _id: ORDER_ID, orderNo: 'SHIV-2026-1', retailer: RETAILER_ID, totalPaise: 49900, paymentMethod: 'upi', returnRequest: { status: 'none' } };
    patch(Order, 'findOne', async () => order);
    patch(PaymentTransaction, 'findOne', () => queryMock({ _id: 'txn-1', paymentStatus: 'payment_success' }));
    let refundState = null;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) { refundState = { ...update.$setOnInsert, ...(update?.$set || {}) }; return { ...refundState }; }
      const setStatus = update?.$set?.status;
      if (setStatus && query?.status?.$in && refundState && !query.status.$in.includes(refundState.status)) return null;
      refundState = { ...(refundState || {}), ...(update?.$set || {}) };
      return { ...refundState };
    });
    patch(RefundTransaction, 'findById', async () => refundState && { ...refundState });
    patch(Order, 'findOneAndUpdate', async (query, update) => ({ ...order, returnRequest: { status: update.$set?.['returnRequest.status'] || 'refunded' } }));
    // Ledger enforces the unique idempotencyKey like the real unique index.
    const ledger = [];
    patch(FinancialTransaction, 'create', async (p) => {
      if (ledger.some((e) => e.idempotencyKey === p.idempotencyKey)) { const error = new Error('dup'); error.code = 11000; throw error; }
      ledger.push(p);
      return p;
    });
    patch(Notification, 'create', noopAsync);
    patch(User, 'find', () => queryMock([{ _id: ADMIN_ID, fcmTokens: [] }]));

    // Two distinct deliveries (different raw bytes, same refund outcome).
    const rawA = JSON.stringify(officialAutoRefundPayload());
    const rawB = JSON.stringify(officialAutoRefundPayload({ refund_type: 'AUTO_REFUND', processed_at: 1766816401000 }));
    await withServer(async (port) => {
      const a = await postWebhook(port, rawA);
      const b = await postWebhook(port, rawB);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      await settle();
    });

    assert.equal(refundState.status, 'success');
    assert.equal(ledger.filter((e) => e.transactionType === 'online_refund_completed').length, 1, 'completed refund ledgered exactly once');
  } finally {
    restoreAll();
  }
});
