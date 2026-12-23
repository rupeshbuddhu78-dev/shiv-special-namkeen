import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { Order } from '../models.js';
import { PaymentTransaction, RefundTransaction, ReconciliationLock, WebhookEvent, recordPaymentAudit } from './models.js';
import { confirmOnlinePayment, releasePendingOrder } from './verification-service.js';
import { refreshRefundStatus } from './refunds.js';
import { createCashfreeClient, CashfreeError } from './cashfree-client.js';

// Background payment reconciliation. Recovers payments when the customer
// never returns from the gateway, the app closes, the website refreshes or
// the backend restarts. A database-backed lease keeps multiple replicas from
// processing the same batch concurrently.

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

async function processPendingRefunds(batchSize, client) {
  const refunds = await RefundTransaction.find({
    status: 'refund_pending',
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
    const webhooks = await retryFailedWebhookEvents();
    state.lastRunAt = new Date();
    state.lastError = null;
    state.lastSummary = `payments ${payments.confirmed}c/${payments.released}r/${payments.pending}p, refunds ${refunds.completed}c/${refunds.failed}f/${refunds.pending}p, webhooks ${webhooks}`;
    await ReconciliationLock.updateOne({ _id: 'payments', leaseOwner }, { $set: { lastRunAt: state.lastRunAt, lastRunSummary: state.lastSummary, leaseOwner: '', leaseExpiresAt: null } }).catch(() => {});
    return { payments, refunds, webhooks };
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
