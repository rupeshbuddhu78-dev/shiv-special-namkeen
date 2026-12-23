import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { Order } from '../models.js';
import { PaymentTransaction, RefundTransaction, ReconciliationLock, WebhookEvent, recordPaymentAudit } from './models.js';
import { confirmOnlinePayment, releasePendingOrder, parseAmountToPaise } from './verification-service.js';
import { refreshRefundStatus, finalizeSuccessfulRefund } from './refunds.js';
import { initiateOnlineRefundForReturn } from './return-service.js';
import { recordFinancialEvent } from '../finance.js';
import { createCashfreeClient } from './cashfree-client.js';

// Background payment reconciliation. Recovers payments when the customer
// never returns from the gateway, the app closes, the website refreshes or
// the backend restarts, and recovers refunds interrupted at any step:
// received-but-uninitiated refunds, refund submissions that never reached
// Cashfree, refunds confirmed at the gateway but not finalized locally, and
// financial ledger entries lost to crashes. A database-backed lease keeps
// multiple replicas from processing the same batch concurrently.

const MAX_ATTEMPTS = 20;
const state = { running: false, lastRunAt: null, lastError: null, lastSummary: '' };

export function reconciliationState() {
  return { ...state, lastRunAt: state.lastRunAt ? state.lastRunAt.toISOString() : null };
}

function backoffMs(attempts) {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 60 * 60_000);
  return base + Math.floor(Math.random() * 30_000); // jitter
}

async function acquireLease(intervalMs) {
  const owner = randomBytes(10).toString('hex');
  const lease = await ReconciliationLock.findOneAndUpdate(
    { _id: 'payments', $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lt: new Date() } }] },
    { $set: { leaseOwner: owner, leaseExpiresAt: new Date(Date.now() + Math.min(intervalMs * 0.8, 4 * 60_000)) } },
    { upsert: true, returnDocument: 'after' },
  ).catch(() => null);
  return lease && lease.leaseOwner === owner ? owner : null;
}

async function processPendingPayments(batchSize, client) {
  const txns = await PaymentTransaction.find({
    paymentStatus: { $in: ['payment_pending', 'payment_processing'] },
    nextCheckAt: { $lte: new Date() },
    reconciliationAttempts: { $lt: MAX_ATTEMPTS },
  }).sort({ nextCheckAt: 1 }).limit(batchSize);

  let confirmed = 0, released = 0, pending = 0;
  for (const txn of txns) {
    let result;
    try {
      result = await confirmOnlinePayment({ orderId: txn.internalOrderId, source: 'reconciliation', client });
    } catch (error) {
      console.error('Payment reconciliation failed:', txn.orderNumber, error.message);
      result = { status: 'uncertain' };
    }
    if (result.status === 'confirmed' || result.status === 'already_confirmed') { confirmed++; continue; }
    if (['failed', 'expired', 'cancelled'].includes(result.status)) {
      const order = await Order.findOne({ _id: txn.internalOrderId, status: 'payment_pending', paymentMethod: 'upi' });
      if (order) await releasePendingOrder({ order, terminalStatus: result.status, source: 'reconciliation' });
      released++;
      continue;
    }
    // not_paid / uncertain / mismatch — retry with exponential backoff + jitter.
    const attempts = (txn.reconciliationAttempts || 0) + 1;
    const update = {
      $set: { lastCheckedAt: new Date(), nextCheckAt: new Date(Date.now() + backoffMs(attempts)) },
      $inc: { reconciliationAttempts: 1 },
    };
    if (result.status === 'mismatch') update.$set.reconciliationStatus = 'manual_review';
    if (attempts >= MAX_ATTEMPTS) update.$set.reconciliationStatus = 'manual_review';
    await PaymentTransaction.updateOne({ _id: txn._id }, update).catch(() => {});
    if (attempts >= MAX_ATTEMPTS || result.status === 'mismatch') {
      await recordPaymentAudit({ entity: 'payment', entityRef: txn.orderNumber, action: 'manual_review_required', to: 'manual_review', amountPaise: txn.amountPaise, source: 'reconciliation', details: `attempts ${attempts}, last status ${result.status}` });
    }
    pending++;
  }
  return { confirmed, released, pending };
}

// Refreshes pending refunds through the official status API. 'requested'
// rows are included: a status-API miss for a requested refund means the
// submission never reached the gateway, and refreshRefundStatus safely
// re-submits the SAME merchant refund_id (idempotent at Cashfree).
async function processPendingRefunds(batchSize, client) {
  const refunds = await RefundTransaction.find({
    status: { $in: ['requested', 'refund_pending'] },
    nextCheckAt: { $lte: new Date() },
    reconciliationAttempts: { $lt: MAX_ATTEMPTS },
  }).sort({ nextCheckAt: 1 }).limit(batchSize);

  let completed = 0, failed = 0, pending = 0;
  for (const refund of refunds) {
    const result = await refreshRefundStatus({ refundId: refund, client }).catch(() => ({ status: 'uncertain' }));
    if (result.status === 'success') { completed++; continue; }
    if (result.status === 'failed') { failed++; continue; }
    if (result.status === 'not_found') { failed++; continue; }
    const attempts = (refund.reconciliationAttempts || 0) + 1;
    await RefundTransaction.updateOne(
      { _id: refund._id, status: 'refund_pending' },
      { $set: { nextCheckAt: new Date(Date.now() + backoffMs(attempts)) }, $inc: { reconciliationAttempts: 1 } },
    ).catch(() => {});
    if (attempts >= MAX_ATTEMPTS) {
      await RefundTransaction.updateOne({ _id: refund._id }, { $set: { status: 'manual_review' } }).catch(() => {});
      await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'manual_review_required', to: 'manual_review', amountPaise: refund.amountPaise, source: 'reconciliation' });
    }
    pending++;
  }
  return { completed, failed, pending };
}

/**
 * Recovers orders an admin marked "received" whose gateway refund was never
 * initiated (backend crash between receipt and refund creation, Cashfree
 * credentials temporarily unavailable, or a timed-out API call). Initiation
 * is idempotent: a refund row already exists for the order is never
 * re-submitted, and the merchant refund_id is deterministic per order.
 */
async function recoverReceivedRefundOrders(batchSize, client) {
  const orders = await Order.find({
    'returnRequest.status': 'received',
    'returnRequest.refundMethod': { $in: ['online', 'upi'] },
    // Small delay so the synchronous request-handling path always goes first.
    'returnRequest.receivedAt': { $lt: new Date(Date.now() - 60_000) },
  }).sort({ 'returnRequest.receivedAt': 1 }).limit(batchSize).catch(() => []);

  let initiated = 0;
  for (const order of orders) {
    const existing = await RefundTransaction.findOne({ orderId: order._id }).sort({ createdAt: -1 }).catch(() => null);
    if (existing && ['requested', 'refund_pending', 'success', 'manual_review'].includes(existing.status)) continue;
    // A definitively failed refund is retried at most once an hour.
    if (existing && existing.status === 'failed' && Date.now() - new Date(existing.updatedAt || 0).getTime() < 60 * 60_000) continue;
    const result = await initiateOnlineRefundForReturn({ order, actorId: null, reason: 'Return received (recovery)', client }).catch((error) => {
      console.error('Received-refund recovery failed:', order.orderNo, error.message);
      return { status: 'error' };
    });
    if (result.status === 'pending') initiated++;
    if (result.status === 'error') {
      await recordPaymentAudit({ entity: 'refund', entityRef: `RET${String(order._id).replace(/[^a-zA-Z0-9]/g, '').slice(-20)}`, action: 'refund_recovery_deferred', amountPaise: order.totalPaise, source: 'reconciliation', details: String(result.reason || '').slice(0, 200) }).catch(() => {});
    }
  }
  return initiated;
}

/**
 * Resolves 'manual_review' refund methods for online orders safely through
 * gateway reconciliation — the ONLY path that can turn an unverified online
 * payment into an original-source refund. Cashfree's own order status, amount
 * and currency decide; anything uncertain stays in manual review.
 */
async function recoverManualReviewRefundMethods(batchSize, client) {
  const orders = await Order.find({
    'returnRequest.status': { $in: ['requested', 'accepted', 'picked_up', 'received', 'refund_pending'] },
    'returnRequest.refundMethod': 'manual_review',
    paymentMethod: 'upi',
  }).sort({ 'returnRequest.requestedAt': 1 }).limit(batchSize).catch(() => []);

  let resolved = 0;
  for (const order of orders) {
    let data;
    try {
      data = await client.getOrder(order.orderNo);
    } catch (error) {
      // Unavailable/uncertain gateway — keep manual review and retry later.
      continue;
    }
    const gatewayStatus = String(data.order_status || '').toUpperCase();
    const amountPaise = parseAmountToPaise(data.order_amount);
    const currencyOk = String(data.order_currency || '').toUpperCase() === 'INR';
    if (gatewayStatus !== 'PAID' || amountPaise === null || amountPaise !== order.totalPaise || !currencyOk) {
      // Not verifiably paid at the gateway — stays in manual review.
      await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'refund_manual_review_kept', amountPaise: order.totalPaise, source: 'reconciliation', details: `gateway status ${gatewayStatus || 'unknown'}` }).catch(() => {});
      continue;
    }
    // Record the verified payment so the refund method can be safely
    // switched to the original source.
    let newlyVerified = false;
    try {
      const transitioned = await PaymentTransaction.updateOne(
        { internalOrderId: order._id, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } },
        { $set: { paymentStatus: 'payment_success', gatewayStatus, verifiedAt: new Date(), paymentCompletedAt: new Date(), lastCheckedAt: new Date(), reconciliationStatus: 'reconciled', failureReason: '' } },
      );
      if (transitioned.modifiedCount === 1) {
        newlyVerified = true;
      } else {
        // Legacy order with no payment row at all (predates the payments
        // system): create a verified record once, idempotently.
        try {
          await PaymentTransaction.create({
            internalOrderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
            cashfreeOrderId: order.orderNo, amountPaise: order.totalPaise, currency: 'INR',
            paymentMethod: 'upi', paymentStatus: 'payment_success', gatewayStatus,
            idempotencyKey: `legacy-verified-${order._id}`, source: 'reconciliation',
            verifiedAt: new Date(), paymentCompletedAt: new Date(), reconciliationStatus: 'reconciled',
          });
          newlyVerified = true;
        } catch (error) {
          if (error?.code !== 11000) throw error; // already recorded on a previous cycle
        }
      }
    } catch (error) {
      console.error('Manual-review payment verification failed:', order.orderNo, error.message);
      continue;
    }
    if (newlyVerified) {
      // Ledger the verified collection exactly once (idempotent).
      await recordFinancialEvent({
        transactionId: `fin-pay-${order._id}-recovery`,
        idempotencyKey: `online_payment_received:${order._id}:recovery`,
        transactionType: 'online_payment_received',
        orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
        paymentMethod: 'upi', amountPaise: order.totalPaise, occurredAt: new Date(),
      }).catch((e) => console.error('Recovery payment ledger entry failed:', e.message));
      await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'legacy_payment_verified', to: 'payment_success', amountPaise: order.totalPaise, source: 'reconciliation' });
    }
    const switched = await Order.updateOne(
      { _id: order._id, 'returnRequest.refundMethod': 'manual_review' },
      { $set: { 'returnRequest.refundMethod': 'online' } },
    );
    if (switched.modifiedCount === 1) resolved++;
    if (order.returnRequest?.status === 'received') {
      // Product already received — start the refund that was waiting on
      // verification (idempotent per merchant refund_id).
      await initiateOnlineRefundForReturn({ order, actorId: null, reason: 'Return received (verified by reconciliation)', client }).catch(() => {});
    }
  }
  return resolved;
}

/**
 * Financial consistency recovery: refunds the gateway already confirmed must
 * have their order update and ledger entry persisted exactly once, and
 * admin-confirmed cash refunds must have their ledger entry. Anything left
 * incomplete by a crash is retried here; every write is idempotent.
 */
async function recoverIncompleteFinancialRecords(batchSize) {
  let recoveredLedger = 0, recoveredOrders = 0;

  // Successful gateway refunds missing finalization (ledger and/or order).
  const refunds = await RefundTransaction.find({
    status: 'success',
    $or: [{ ledgerRecordedAt: null }, { orderFinalizedAt: null }],
  }).sort({ completedAt: -1 }).limit(batchSize).catch(() => []);
  for (const refund of refunds) {
    const result = await finalizeSuccessfulRefund(refund, { source: 'reconciliation' }).catch(() => null);
    if (result) {
      if (result.ledgerRecorded) recoveredLedger++;
      if (result.completedOrder) recoveredOrders++;
    }
  }

  // Admin-confirmed cash refunds missing their ledger entry.
  const orders = await Order.find({
    'returnRequest.status': 'paid',
    'returnRequest.ledgerRecordedAt': null,
  }).sort({ 'returnRequest.refundedAt': -1 }).limit(batchSize).catch(() => []);
  for (const order of orders) {
    const amountPaise = order.returnRequest?.refundAmountPaise || order.totalPaise;
    const reference = order.returnRequest?.refundReference || '';
    try {
      await recordFinancialEvent({
        transactionId: `fin-${reference || order._id}`,
        idempotencyKey: `cash_refund_completed:${order._id}`,
        transactionType: 'cash_refund_completed',
        orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
        paymentMethod: 'cod', refundMethod: 'cash',
        amountPaise, refundReference: reference,
        processedBy: order.returnRequest?.processedBy || null,
        occurredAt: order.returnRequest?.refundedAt || new Date(),
      });
      recoveredLedger++;
    } catch (error) {
      console.error('Cash-refund ledger recovery failed:', order.orderNo, error.message);
      continue;
    }
    await Order.updateOne({ _id: order._id }, { $set: { 'returnRequest.ledgerRecordedAt': new Date() } }).catch(() => {});
  }
  return { recoveredLedger, recoveredOrders };
}

async function retryFailedWebhookEvents() {
  const events = await WebhookEvent.find({ processedAt: { $ne: null }, processingError: { $ne: '' }, duplicate: { $ne: true }, receivedAt: { $lt: new Date(Date.now() - 60_000) } }).sort({ receivedAt: 1 }).limit(10);
  for (const event of events) {
    // Signature already verified at delivery time; safe to re-run logic.
    // (Only payment/refund events stored meaningful payloads.)
    console.warn('Webhook event needs manual review:', event.eventId, event.type, event.processingError);
  }
  return events.length;
}

export async function runReconciliationCycle({ batchSize = null, client = createCashfreeClient() } = {}) {
  if (state.running) return { skipped: 'already-running' };
  state.running = true;
  try {
    const intervalMs = config.payments.reconciliationIntervalMs;
    const leaseOwner = await acquireLease(intervalMs);
    if (!leaseOwner) return { skipped: 'lease-held' };
    const size = batchSize || config.payments.reconciliationBatch;
    const payments = await processPendingPayments(size, client);
    const refunds = await processPendingRefunds(size, client);
    const receivedRecovery = await recoverReceivedRefundOrders(size, client);
    const manualReviewRecovery = await recoverManualReviewRefundMethods(size, client);
    const financialRecovery = await recoverIncompleteFinancialRecords(size);
    const webhooks = await retryFailedWebhookEvents();
    state.lastRunAt = new Date();
    state.lastError = null;
    state.lastSummary = `payments ${payments.confirmed}c/${payments.released}r/${payments.pending}p, refunds ${refunds.completed}c/${refunds.failed}f/${refunds.pending}p, received-recovery ${receivedRecovery}, manual-review-recovery ${manualReviewRecovery}, financial-recovery ${financialRecovery.recoveredLedger}l/${financialRecovery.recoveredOrders}o, webhooks ${webhooks}`;
    await ReconciliationLock.updateOne({ _id: 'payments', leaseOwner }, { $set: { lastRunAt: state.lastRunAt, lastRunSummary: state.lastSummary, leaseOwner: '', leaseExpiresAt: null } }).catch(() => {});
    return { payments, refunds, receivedRecovery, manualReviewRecovery, financialRecovery, webhooks };
  } catch (error) {
    state.lastError = error.message;
    console.error('Payment reconciliation cycle failed:', error.message);
    return { error: error.message };
  } finally {
    state.running = false;
  }
}

export function startPaymentReconciliationWorker({ intervalMs = config.payments.reconciliationIntervalMs } = {}) {
  const timer = setInterval(() => { runReconciliationCycle().catch(() => {}); }, Math.max(60_000, intervalMs));
  timer.unref?.();
  const initial = setTimeout(() => { runReconciliationCycle().catch(() => {}); }, 30_000);
  initial.unref?.();
  return {
    stop() { clearInterval(timer); clearTimeout(initial); },
    state: reconciliationState,
    runOnce: runReconciliationCycle,
  };
}
