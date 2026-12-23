import test from 'node:test';
import assert from 'node:assert/strict';

process.env.CASHFREE_WEBHOOK_SECRET = 'test-webhook-secret';

const { app } = await import('../src/app.js');
const {
  detectRefundMethod, confirmCashRefund, refundCancelledOrder,
  initiateOnlineRefundForReturn, isOnlineRefund,
} = await import('../src/payments/return-service.js');
const { refreshRefundStatus } = await import('../src/payments/refunds.js');
const { recordFinancialEvent, financeSummary } = await import('../src/finance.js');
const { sanitizeCell, toCsv, toPdfSummary, inrPaise } = await import('../src/report-export.js');
const { notifyUser } = await import('../src/notifications.js');
const { Order, User, Notification, FinancialTransaction } = await import('../src/models.js');
const { PaymentTransaction, RefundTransaction, PaymentAudit } = await import('../src/payments/models.js');
const { CashfreeError, createCashfreeClient } = await import('../src/payments/cashfree-client.js');

// Same monkey-patch pattern as payments.test.js: no database required.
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
function queryMock(value) {
  const promise = Promise.resolve(value);
  promise.sort = () => promise;
  promise.lean = () => promise;
  promise.limit = () => promise;
  promise.select = () => promise;
  return promise;
}
function patchDefaults() {
  patch(Order, 'findOne', () => queryMock(null));
  patch(Order, 'findOneAndUpdate', async () => null);
  patch(Order, 'updateOne', noopAsync);
  patch(User, 'find', () => queryMock([]));
  patch(User, 'findOne', async () => null);
  patch(User, 'updateOne', noopAsync);
  patch(PaymentTransaction, 'findOne', () => queryMock(null));
  patch(RefundTransaction, 'findOne', async () => null);
  patch(RefundTransaction, 'findOneAndUpdate', async () => null);
  patch(RefundTransaction, 'find', () => queryMock([]));
  patch(RefundTransaction, 'updateOne', noopAsync);
  patch(RefundTransaction, 'findById', async () => null);
  patch(RefundTransaction, 'aggregate', async () => [{}]);
  patch(Notification, 'create', noopAsync);
  patch(Notification, 'countDocuments', async () => 0);
  patch(FinancialTransaction, 'create', noopAsync);
  patch(PaymentAudit, 'create', noopAsync);
  patch(FinancialTransaction, 'aggregate', async () => [{}]);
}

test('refund management routes are registered', () => {
  const routes = app._router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({ path: layer.route.path, methods: layer.route.methods }));
  for (const [path, method] of [
    ['/api/orders/:id/return', 'post'],
    ['/api/orders/:id/return/status', 'patch'],
    ['/api/orders/:id/return/cash-confirm', 'post'],
    ['/api/admin/refunds/summary', 'get'],
    ['/api/admin/refunds/records', 'get'],
    ['/api/admin/refunds/:orderId/details', 'get'],
    ['/api/admin/finance-summary', 'get'],
    ['/api/admin/finance/ledger', 'get'],
    ['/api/admin/reports/export', 'get'],
    ['/api/notifications', 'get'],
    ['/api/notifications/unread-count', 'get'],
    ['/api/notifications/:id/read', 'patch'],
    ['/api/notifications/read-all', 'post'],
  ]) {
    assert.ok(routes.some((route) => route.path === path && route.methods[method]), `${method.toUpperCase()} ${path} is missing`);
  }
});

test('refund method is auto-detected from the verified payment, never from client input', async () => {
  patchDefaults();
  try {
    const onlineOrder = { _id: 'o1', paymentMethod: 'upi' };
    const codOrder = { _id: 'o2', paymentMethod: 'cod' };
    patch(PaymentTransaction, 'findOne', () => queryMock({ paymentStatus: 'payment_success' }));
    assert.equal(await detectRefundMethod(onlineOrder), 'online');
    patch(PaymentTransaction, 'findOne', () => queryMock(null));
    assert.equal(await detectRefundMethod(onlineOrder), 'cash', 'unverified online payment must refund as cash');
    assert.equal(await detectRefundMethod(codOrder), 'cash');
    // Legacy values from old records/clients are treated as online.
    assert.equal(isOnlineRefund('upi'), true);
    assert.equal(isOnlineRefund('online'), true);
    assert.equal(isOnlineRefund('cash'), false);
  } finally {
    restoreAll();
  }
});

test('cash refund confirmation records admin, amount, note and unique reference once', async () => {
  patchDefaults();
  try {
    const updates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      updates.push({ query, update });
      return { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', returnRequest: { status: 'paid', refundAmountPaise: 50000, refundReference: update.$set['returnRequest.refundReference'] } };
    });
    const order = { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', totalPaise: 50000, returnRequest: { status: 'received', refundMethod: 'cash' } };
    const result = await confirmCashRefund({ order, adminId: 'admin-1', note: 'paid at counter' });
    assert.equal(result.status, 'success');
    assert.match(result.refundReference, /^CRN-\d{8}-/);
    assert.equal(updates[0].update.$set['returnRequest.processedBy'], 'admin-1');
    assert.equal(updates[0].update.$set['returnRequest.refundAmountPaise'], 50000);
    assert.equal(updates[0].update.$set['returnRequest.status'], 'paid');
    // Cash refunds must never call Cashfree APIs; the ledger entry records it instead.
    assert.equal(updates.length, 1);
  } finally {
    restoreAll();
  }
});

test('duplicate cash refund confirmation is impossible', async () => {
  patchDefaults();
  try {
    patch(Order, 'findOneAndUpdate', async () => null); // second confirm finds nothing
    const order = { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', totalPaise: 50000, returnRequest: { status: 'paid', refundMethod: 'cash' } };
    const result = await confirmCashRefund({ order, adminId: 'admin-1' });
    assert.equal(result.status, 'conflict');
    assert.match(result.reason, /already confirmed/i);
  } finally {
    restoreAll();
  }
});

test('cash refund confirmation rejects online orders', async () => {
  patchDefaults();
  try {
    patch(Order, 'findOneAndUpdate', async () => null); // refundMethod 'cash' guard matches nothing
    const order = { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', totalPaise: 50000, returnRequest: { status: 'received', refundMethod: 'online' } };
    const result = await confirmCashRefund({ order, adminId: 'admin-1' });
    assert.equal(result.status, 'conflict');
  } finally {
    restoreAll();
  }
});

test('received online return initiates an original-source gateway refund', async () => {
  patchDefaults();
  try {
    const refundCalls = [];
    // requestGatewayRefund path: no existing refund, payment verified, create succeeds.
    patch(RefundTransaction, 'findOne', async () => null);
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      refundCalls.push(update);
      if (update.$setOnInsert) {
        return { _id: 'ref1', internalRefundId: update.$setOnInsert.internalRefundId, amountPaise: update.$setOnInsert.amountPaise, cashfreeRefundId: 'cf-r1', status: 'refund_pending' };
      }
      return { _id: 'ref1', internalRefundId: 'RET1', amountPaise: 50000, cashfreeRefundId: 'cf-r1', status: 'refund_pending' };
    });
    patch(RefundTransaction, 'find', () => queryMock([]));
    patch(PaymentTransaction, 'findOne', () => queryMock({ paymentStatus: 'payment_success', amountPaise: 50000 }));
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push(update);
      return { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', returnRequest: { status: 'refund_pending' } };
    });
    const order = { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', totalPaise: 50000, paymentMethod: 'upi' };
    const result = await initiateOnlineRefundForReturn({ order, actorId: 'admin-1', reason: 'Return received' });
    assert.equal(result.status, 'pending');
    assert.equal(refundCalls[0].$setOnInsert.internalRefundId, `RET${'o1'}`);
    assert.equal(orderUpdates[0].$set['returnRequest.status'], 'refund_pending');
    assert.equal(orderUpdates[0].$set['returnRequest.refundReference'], 'cf-r1');
  } finally {
    restoreAll();
  }
});

test('pre-delivery cancellation refunds verified online payments only', async () => {
  patchDefaults();
  try {
    // COD order: no gateway call, no refund record.
    let gatewayCalls = 0;
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => {
      if (update?.$setOnInsert) gatewayCalls++;
      return { _id: 'ref1', internalRefundId: 'CAN1', amountPaise: 50000, cashfreeRefundId: 'cf-c1', status: 'refund_pending' };
    });
    patch(RefundTransaction, 'findOne', async () => null);
    patch(RefundTransaction, 'find', () => queryMock([]));
    patch(PaymentTransaction, 'findOne', () => queryMock(null));
    patch(Order, 'findOneAndUpdate', async () => null);
    const cod = await refundCancelledOrder({ order: { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', totalPaise: 50000, paymentMethod: 'cod' }, actorId: 'admin-1' });
    assert.equal(cod.status, 'skipped');
    assert.equal(gatewayCalls, 0, 'Cashfree must never be called for COD cancellations');

    // Verified online payment: gateway refund initiated to the original source.
    patch(PaymentTransaction, 'findOne', () => queryMock({ paymentStatus: 'payment_success', amountPaise: 50000 }));
    patch(Order, 'findOne', () => queryMock(null));
    patch(Order, 'findOneAndUpdate', async (query, update) => ({ _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', returnRequest: { status: 'refund_pending', refundReference: update.$set['returnRequest.refundReference'] } }));
    const online = await refundCancelledOrder({ order: { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', totalPaise: 50000, paymentMethod: 'upi' }, actorId: 'admin-1' });
    assert.equal(online.status, 'pending');
    assert.equal(gatewayCalls, 1);
  } finally {
    restoreAll();
  }
});

test('gateway-confirmed refund marks success, ledger and notifications exactly once', async () => {
  patchDefaults();
  try {
    const txnUpdates = [];
    patch(RefundTransaction, 'findOneAndUpdate', async (query, update) => ({ _id: 'r1', internalRefundId: 'RET1', orderId: 'o1', orderNumber: 'SHIV-1', amountPaise: 50000, cashfreeRefundId: 'cf-r1', status: update.$set?.status || 'refund_pending' }));
    const orderUpdates = [];
    patch(Order, 'findOneAndUpdate', async (query, update) => {
      orderUpdates.push(query);
      return { _id: 'o1', orderNo: 'SHIV-1', retailer: 'r1', returnRequest: { status: 'refunded' } };
    });
    const ledgerCalls = [];
    patch(FinancialTransaction, 'create', async (payload) => { ledgerCalls.push(payload); return payload; });
    const notifications = [];
    patch(User, 'find', () => queryMock([{ _id: 'admin-1', fcmTokens: [] }]));
    patch(Notification, 'create', async (payload) => { notifications.push(payload); return payload; });
    const refund = { _id: 'r1', internalRefundId: 'RET1', orderId: 'o1', orderNumber: 'SHIV-1', amountPaise: 50000, cashfreeRefundId: 'cf-r1', status: 'refund_pending' };
    const result = await refreshRefundStatus({
      refundId: refund,
      client: { getRefund: async () => ({ refund_status: 'SUCCESS' }) },
    });
    assert.equal(result.status, 'success');
    assert.equal(ledgerCalls.length, 1, 'exactly one ledger entry per completed refund');
    assert.equal(ledgerCalls[0].idempotencyKey, 'online_refund_completed:RET1');
    assert.deepEqual(orderUpdates[0]['returnRequest.refundMethod'].$in, ['online', 'upi'], 'legacy upi records are still completed');
    assert.ok(notifications.some((n) => /refund/i.test(n.title) && n.audience === 'customer'));
    assert.ok(notifications.some((n) => n.audience === 'admin'));
  } finally {
    restoreAll();
  }
});

test('financial ledger entries are idempotent and never duplicated', async () => {
  patchDefaults();
  try {
    const creates = [];
    patch(FinancialTransaction, 'create', async (payload) => { creates.push(payload); return payload; });
    const entry = { transactionId: 'fin-1', idempotencyKey: 'online_payment_received:o1:pay1', transactionType: 'online_payment_received', amountPaise: 50000 };
    await recordFinancialEvent(entry);
    assert.equal(creates.length, 1);
    // A replay of the same event (duplicate key) resolves to null, never throws.
    patch(FinancialTransaction, 'create', async () => { const error = new Error('dup'); error.code = 11000; throw error; });
    assert.equal(await recordFinancialEvent(entry), null);
  } finally {
    restoreAll();
  }
});

test('finance summary: net collected = online + cash collected − completed refunds', async () => {
  patchDefaults();
  try {
    patch(FinancialTransaction, 'aggregate', async (pipeline) => {
      if (pipeline[0].$match.transactionType === undefined && JSON.stringify(pipeline).includes('online_payment_received')) {
        return [{ onlineCollectedPaise: 1000000, cashCollectedPaise: 500000, onlineRefundCompletedPaise: 100000, cashRefundCompletedPaise: 50000 }];
      }
      return [{}];
    });
    patch(RefundTransaction, 'aggregate', async () => [{}]);
    patch(Order, 'aggregate', async () => [{}]);
    const summary = await financeSummary({});
    assert.equal(summary.onlineCollectedPaise, 1000000);
    assert.equal(summary.cashCollectedPaise, 500000);
    assert.equal(summary.totalCollectedPaise, 1500000);
    assert.equal(summary.totalCompletedRefundsPaise, 150000);
    assert.equal(summary.netCollectedPaise, 1350000);
    assert.equal(summary.pendingRefundPaise, 0, 'pending refunds are reported separately, never netted');
  } finally {
    restoreAll();
  }
});

test('notification writes deduplicate and never interrupt financial flows', async () => {
  patchDefaults();
  try {
    const error = new Error('duplicate notification'); error.code = 11000;
    patch(Notification, 'create', async () => { throw error; });
    await assert.doesNotReject(() => notifyUser('u1', { title: 'Refund initiated', body: 'test', type: 'refund_initiated' }));
  } finally {
    restoreAll();
  }
});

test('report exports are protected against spreadsheet formula injection', () => {
  assert.equal(sanitizeCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeCell('+1'), "'+1");
  assert.equal(sanitizeCell('-1'), "'-1");
  assert.equal(sanitizeCell('@cmd'), "'@cmd");
  assert.equal(sanitizeCell('plain text'), 'plain text');
  const csv = toCsv([{ note: '=cmd' }], [{ label: 'Note', value: (r) => r.note }]);
  assert.match(csv, /'=cmd/);
});

test('PDF summary carries branding and Indian currency formatting', () => {
  assert.equal(inrPaise(1350000), 'Rs. 13,500.00');
  const pdf = toPdfSummary({ title: 'Refund Report', subtitle: 'test', generatedAt: '23/12/2026', lines: [{ label: 'Net collected', value: 'Rs. 13,500.00' }] });
  const text = pdf.toString('latin1');
  assert.match(text, /^%PDF-1.4/);
  assert.match(text, /Shiv Special Namkeen/);
  assert.match(text, /%%EOF$/);
});
