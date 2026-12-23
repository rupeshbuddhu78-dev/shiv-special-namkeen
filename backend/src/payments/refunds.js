import { Order } from '../models.js';
import { PaymentTransaction, RefundTransaction, recordPaymentAudit } from './models.js';
import { createCashfreeClient, CashfreeError } from './cashfree-client.js';
import { rupeesString, parseAmountToPaise } from './verification-service.js';
import { recordFinancialEvent } from '../finance.js';
import { notifyCustomerOfReturnUpdate, notifyAdminsOfRefundEvent } from '../notifications.js';

// Cashfree refund lifecycle. A refund is only marked successful after the
// gateway confirms it AND the response is verified to belong to our merchant
// order and merchant refund_id with the exact amount and currency.
// Submissions that time out stay pending and are reconciled by checking the
// original refund_id via GET /orders/{order_id}/refunds/{refund_id} before
// any retry. The Cashfree-generated cf_refund_id is stored separately from
// our merchant refund_id (internalRefundId).

function errorIs(error, kind) {
  return error instanceof CashfreeError && error.kind === kind;
}

async function setRefund(query, update) {
  return RefundTransaction.findOneAndUpdate(query, { $set: update }, { returnDocument: 'after' });
}

async function activeRefundPaise(orderId, excludeId) {
  const rows = await RefundTransaction.find({ orderId, _id: { $ne: excludeId }, status: { $in: ['requested', 'refund_pending', 'success'] } }).select('amountPaise').lean();
  return rows.reduce((sum, row) => sum + (row.amountPaise || 0), 0);
}

/**
 * Requests a gateway refund for an online order. Idempotent on
 * internalRefundId (our merchant refund id), capped at the captured payment
 * amount, and never double-submitted because the pending row is created
 * before the call and reconciliation always checks the original refund
 * status first.
 */
export async function requestGatewayRefund({ order, actorId = null, reason = 'Return received', amountPaise = order.totalPaise, internalRefundId, client = createCashfreeClient() }) {
  const existing = await RefundTransaction.findOne({ internalRefundId });
  if (existing && ['requested', 'refund_pending', 'success'].includes(existing.status)) {
    return { status: 'pending', refund: existing, message: 'Refund already requested for this order.' };
  }
  if (amountPaise <= 0 || amountPaise > order.totalPaise) {
    return { status: 'error', reason: 'Refund amount is invalid for this order.' };
  }
  const payment = await PaymentTransaction.findOne({ internalOrderId: order._id, paymentStatus: 'payment_success' }).sort({ verifiedAt: -1 });
  if (!payment) {
    return { status: 'error', reason: 'No verified online payment found for this order. Refund must be reconciled manually.' };
  }

  const refund = await RefundTransaction.findOneAndUpdate(
    { internalRefundId },
    {
      $setOnInsert: {
        internalRefundId, orderId: order._id, orderNumber: order.orderNo,
        customerId: order.retailer || null,
        paymentTransaction: payment._id, amountPaise, reason,
        status: 'requested', requestedBy: actorId, approvedBy: actorId,
        nextCheckAt: new Date(Date.now() + 5 * 60_000),
      },
    },
    { upsert: true, returnDocument: 'after' },
  );

  // Cap: total refunds must never exceed the captured payment.
  const committed = await activeRefundPaise(order._id, refund._id);
  if (committed + amountPaise > payment.amountPaise) {
    const failed = await setRefund({ _id: refund._id, status: { $in: ['requested'] } }, { status: 'failed', failureReason: 'refund_exceeds_captured_payment' });
    await recordPaymentAudit({ entity: 'refund', entityRef: internalRefundId, action: 'refund_rejected', to: 'failed', amountPaise, source: 'refund', actorId, details: 'Total refunds exceed captured payment' });
    return { status: 'error', reason: 'Total refund amount exceeds the captured payment for this order.', refund: failed };
  }

  try {
    const data = await client.createRefund(order.orderNo, {
      refund_amount: rupeesString(amountPaise),
      refund_id: internalRefundId,
      refund_note: String(reason).slice(0, 200),
    });
    // cf_refund_id is the gateway-generated id — kept strictly separate from
    // the merchant refund_id (internalRefundId) we control.
    const updated = await setRefund({ _id: refund._id }, {
      status: 'refund_pending',
      cashfreeRefundId: String(data?.cf_refund_id || ''),
      lastCheckedAt: new Date(),
      nextCheckAt: new Date(Date.now() + 5 * 60_000),
      failureReason: '',
    });
    await recordPaymentAudit({ entity: 'refund', entityRef: internalRefundId, action: 'refund_requested', from: 'requested', to: 'refund_pending', amountPaise, source: 'refund', actorId });
    return { status: 'pending', refund: updated };
  } catch (error) {
    if (error instanceof CashfreeError && (error.uncertain || error.kind === 'auth')) {
      // Submission outcome unknown or credentials rejected: keep pending and
      // let reconciliation verify the original refund before any retry.
      const updated = await setRefund({ _id: refund._id, status: { $in: ['requested'] } }, {
        status: 'refund_pending', failureReason: `submission ${error.kind}`, lastCheckedAt: new Date(), nextCheckAt: new Date(Date.now() + 2 * 60_000),
      });
      await recordPaymentAudit({ entity: 'refund', entityRef: internalRefundId, action: 'refund_submission_uncertain', to: 'refund_pending', amountPaise, source: 'refund', actorId, details: error.kind });
      return { status: 'pending', refund: updated };
    }
    const failed = await setRefund({ _id: refund._id, status: { $in: ['requested', 'refund_pending'] } }, { status: 'failed', failureReason: String(error.message).slice(0, 300) });
    await recordPaymentAudit({ entity: 'refund', entityRef: internalRefundId, action: 'refund_failed', to: 'failed', amountPaise, source: 'refund', actorId, details: String(error.message).slice(0, 200) });
    return { status: 'error', reason: error.message, refund: failed };
  }
}

/**
 * Completes the financial side effects of a successful gateway refund:
 * original order update, financial ledger entry, customer and admin
 * notifications. Every step is idempotent and failure-tolerant — a failed
 * ledger or order write leaves ledgerRecordedAt/orderFinalizedAt unset so the
 * reconciliation worker retries it; the refund itself stays SUCCESS.
 */
export async function finalizeSuccessfulRefund(refund, { source = 'reconciliation', orderUpdate = null } = {}) {
  const reference = refund.cashfreeRefundId || refund.internalRefundId;

  const update = orderUpdate || {
    filter: { _id: refund.orderId, 'returnRequest.status': { $in: ['refund_pending', 'received'] }, 'returnRequest.refundMethod': { $in: ['online', 'upi'] } },
    set: {
      'returnRequest.status': 'refunded',
      'returnRequest.refundedAt': new Date(),
      'returnRequest.refundReference': reference,
      'returnRequest.refundAmountPaise': refund.amountPaise,
    },
  };

  let completedOrder = null;
  try {
    completedOrder = await Order.findOneAndUpdate(update.filter, { $set: update.set }, { returnDocument: 'after' });
    await RefundTransaction.updateOne({ _id: refund._id }, { $set: { orderFinalizedAt: new Date() } });
  } catch (error) {
    console.error('Refund order finalization failed:', error.message);
  }

  // Financial ledger — idempotent so webhook + reconciliation never
  // double-count; the recorded flag is only set when the write succeeded
  // (duplicate-key means it was already recorded, which also succeeds).
  let ledgerRecorded = false;
  try {
    await recordFinancialEvent({
      transactionId: `fin-${refund.internalRefundId}-success`,
      idempotencyKey: `online_refund_completed:${refund.internalRefundId}`,
      transactionType: 'online_refund_completed',
      orderId: refund.orderId, orderNumber: refund.orderNumber,
      customerId: refund.customerId || null,
      paymentMethod: 'upi', refundMethod: 'online',
      amountPaise: refund.amountPaise,
      gatewayReference: String(refund.cashfreeRefundId || ''),
      refundReference: String(reference),
      occurredAt: refund.completedAt || new Date(),
    });
    ledgerRecorded = true;
  } catch (error) {
    console.error('Refund ledger entry failed:', error.message);
  }
  if (ledgerRecorded) {
    await RefundTransaction.updateOne({ _id: refund._id, ledgerRecordedAt: null }, { $set: { ledgerRecordedAt: new Date() } }).catch(() => {});
  }

  // Notifications are best-effort with dedupe keys; they can never interrupt
  // financial processing.
  const orderForNotify = completedOrder || await Order.findById(refund.orderId).catch(() => null);
  if (orderForNotify) {
    await notifyCustomerOfReturnUpdate(orderForNotify, {
      title: 'Refund successful',
      body: `Your refund of ₹${(refund.amountPaise / 100).toFixed(2)} for order ${orderForNotify.orderNo} has been successfully processed. Bank credit time may vary.`,
      type: 'refund_successful', amountPaise: refund.amountPaise,
      refundReference: reference,
      dedupeKey: `refund_success:${refund.internalRefundId}`,
    }).catch((e) => console.error('Refund success customer notification failed:', e.message));
    await notifyAdminsOfRefundEvent(orderForNotify, {
      title: 'Refund successful',
      body: `Cashfree confirmed a successful refund of ₹${(refund.amountPaise / 100).toFixed(2)} for order ${orderForNotify.orderNo}.`,
      type: 'refund_successful', amountPaise: refund.amountPaise,
      refundReference: reference,
      dedupeKey: `refund_success:${refund.internalRefundId}`,
    }).catch((e) => console.error('Refund success admin notification failed:', e.message));
  }
  return { completedOrder, ledgerRecorded };
}

// Verifies that a gateway refund response really belongs to OUR merchant
// order, OUR merchant refund id, with the exact amount and INR currency.
// Missing currency information is NEVER assumed to be INR.
function verifyGatewayRefundIdentity(refund, data) {
  const payloadOrder = String(data?.order_id || '');
  const payloadRefundId = String(data?.refund_id || '');
  const payloadAmount = parseAmountToPaise(data?.refund_amount);
  const payloadCurrency = String(data?.refund_currency || '').trim().toUpperCase();
  if (payloadOrder !== String(refund.orderNumber || '')) return 'order mismatch';
  if (payloadRefundId !== String(refund.internalRefundId || '')) return 'refund id mismatch';
  if (payloadAmount === null || payloadAmount !== Number(refund.amountPaise)) return 'amount mismatch';
  if (!payloadCurrency) return 'refund currency missing';
  if (payloadCurrency !== 'INR') return 'currency mismatch';
  return null;
}

async function completeVerifiedRefund(refund, data, lastCheckedAt) {
  const mismatch = verifyGatewayRefundIdentity(refund, data);
  if (mismatch) {
    // Never mark SUCCESS on a response that does not match our order/refund,
    // amount or currency — flag for manual financial review instead.
    const flagged = await setRefund({ _id: refund._id, status: { $in: ['requested', 'refund_pending'] } }, { status: 'manual_review', failureReason: `gateway verification failed: ${mismatch}`, lastCheckedAt });
    await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'refund_verification_mismatch', to: 'manual_review', amountPaise: refund.amountPaise, source: 'reconciliation', details: mismatch });
    const order = await Order.findById(refund.orderId).catch(() => null);
    if (order) {
      await notifyAdminsOfRefundEvent(order, {
        title: 'Refund verification mismatch',
        body: `Refund for order ${order.orderNo} returned gateway data that does not match this order (${mismatch}). Manual review required.`,
        type: 'refund_attention', amountPaise: refund.amountPaise,
        dedupeKey: `refund_mismatch:${refund.internalRefundId}`,
      }).catch(() => {});
    }
    return { status: 'manual_review', refund: flagged || refund };
  }

  // Atomic transition: exactly one caller marks this refund successful.
  const cfId = String(data?.cf_refund_id || refund.cashfreeRefundId || '');
  const updated = await setRefund(
    { _id: refund._id, status: { $in: ['requested', 'refund_pending'] } },
    { status: 'success', completedAt: new Date(), lastCheckedAt, failureReason: '', ...(cfId ? { cashfreeRefundId: cfId } : {}) },
  );
  if (!updated) {
    // A concurrent webhook/reconciliation call already completed it. Ensure
    // finalization (order + ledger) has happened, then report success.
    const existing = await RefundTransaction.findById(refund._id).catch(() => null) || refund;
    await finalizeSuccessfulRefund(existing, { source: 'reconciliation' }).catch(() => {});
    return { status: 'success', refund: existing };
  }
  await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'refund_completed', from: 'refund_pending', to: 'success', amountPaise: refund.amountPaise, source: 'reconciliation' });
  await finalizeSuccessfulRefund(updated, { source: 'reconciliation' });
  return { status: 'success', refund: updated };
}

/**
 * A refund row in 'requested' state means the row was persisted but the
 * gateway never recorded our merchant refund_id (crash or timeout before
 * createRefund completed). Re-submitting with the SAME refund_id is
 * idempotent at Cashfree, so this can never double-transfer money.
 */
async function resubmitRequestedRefund(refund, client) {
  try {
    const data = await client.createRefund(refund.orderNumber, {
      refund_amount: rupeesString(refund.amountPaise),
      refund_id: refund.internalRefundId,
      refund_note: String(refund.reason || 'Refund').slice(0, 200),
    });
    const updated = await setRefund({ _id: refund._id, status: { $in: ['requested'] } }, {
      status: 'refund_pending',
      cashfreeRefundId: String(data?.cf_refund_id || ''),
      lastCheckedAt: new Date(),
      nextCheckAt: new Date(Date.now() + 5 * 60_000),
      failureReason: '',
    });
    await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'refund_resubmitted', from: 'requested', to: 'refund_pending', amountPaise: refund.amountPaise, source: 'reconciliation' });
    return { status: 'pending', refund: updated || refund };
  } catch (error) {
    if (error instanceof CashfreeError && (error.uncertain || error.kind === 'auth')) {
      const updated = await setRefund({ _id: refund._id, status: { $in: ['requested'] } }, {
        status: 'refund_pending', failureReason: `resubmission ${error.kind}`,
        lastCheckedAt: new Date(), nextCheckAt: new Date(Date.now() + 2 * 60_000),
      });
      return { status: 'pending', refund: updated || refund };
    }
    const failed = await setRefund({ _id: refund._id, status: { $in: ['requested', 'refund_pending'] } }, { status: 'failed', failureReason: String(error.message).slice(0, 300), lastCheckedAt: new Date() });
    await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'refund_failed', to: 'failed', amountPaise: refund.amountPaise, source: 'reconciliation', details: String(error.message).slice(0, 200) });
    return { status: 'error', reason: error.message, refund: failed || refund };
  }
}

// Refreshes a refund from Cashfree using the official endpoint
// GET /orders/{order_id}/refunds/{refund_id} with the merchant order id and
// our merchant refund_id. Only a gateway-confirmed and identity-verified
// refund is marked successful, together with its order state, ledger entry
// and notifications.
export async function refreshRefundStatus({ refundId, client = createCashfreeClient() }) {
  const refund = typeof refundId === 'string'
    ? await RefundTransaction.findOne({ $or: [{ internalRefundId: refundId }, { cashfreeRefundId: refundId }] })
    : refundId;
  if (!refund) return { status: 'not_found' };
  if (refund.status === 'success') {
    // Crash-recovery: a refund already marked successful may still be missing
    // its order update or ledger entry — re-run the idempotent finalization.
    await finalizeSuccessfulRefund(refund, { source: 'reconciliation' }).catch(() => {});
    return { status: 'success', refund };
  }
  if (refund.status === 'failed' || refund.status === 'manual_review') return { status: refund.status, refund };

  const orderNumber = refund.orderNumber;
  if (!orderNumber) return { status: 'not_found' };
  try {
    const data = await client.getRefund(orderNumber, refund.internalRefundId);
    const status = String(data?.refund_status || data?.status || '').toUpperCase();
    const lastCheckedAt = new Date();
    if (['SUCCESS', 'AUTO_REFUNDED'].includes(status)) {
      return completeVerifiedRefund(refund, data, lastCheckedAt);
    }
    if (['FAILED', 'CANCELLED'].includes(status)) {
      const updated = await setRefund({ _id: refund._id }, { status: 'failed', failureReason: `gateway ${status.toLowerCase()}`, lastCheckedAt });
      await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'refund_failed', from: 'refund_pending', to: 'failed', amountPaise: refund.amountPaise, source: 'reconciliation' });
      const failedOrder = await Order.findOne({ _id: refund.orderId }).catch(() => null);
      if (failedOrder) {
        await notifyAdminsOfRefundEvent(failedOrder, {
          title: 'Refund attention required',
          body: `Refund for order ${failedOrder.orderNo} requires reconciliation.`,
          type: 'refund_attention', amountPaise: refund.amountPaise,
          dedupeKey: `refund_failed:${refund.internalRefundId}`,
        }).catch(() => {});
        await notifyCustomerOfReturnUpdate(failedOrder, {
          title: 'Refund under review',
          body: 'Your refund is under review. Our team will update you shortly.',
          type: 'refund_pending', amountPaise: refund.amountPaise,
          dedupeKey: `refund_failed:${refund.internalRefundId}`,
        }).catch(() => {});
      }
      return { status: 'failed', refund: updated };
    }
    const updated = await setRefund({ _id: refund._id }, { lastCheckedAt, nextCheckAt: new Date(Date.now() + 10 * 60_000) });
    return { status: 'pending', refund: updated };
  } catch (error) {
    // 'requested' + not-found at the gateway = submission never reached
    // Cashfree; safe to re-submit the same merchant refund_id.
    if (error instanceof CashfreeError && error.kind === 'not-found' && refund.status === 'requested') {
      return resubmitRequestedRefund(refund, client);
    }
    const attempts = (refund.reconciliationAttempts || 0) + 1;
    const backoff = Math.min(2 * 60_000 * 2 ** attempts, 60 * 60_000);
    const update = { lastCheckedAt: new Date(), nextCheckAt: new Date(Date.now() + backoff), reconciliationAttempts: attempts };
    if (error instanceof CashfreeError && error.kind === 'not-found' && attempts >= 3) {
      update.status = 'manual_review';
      update.failureReason = 'refund not found at gateway';
    }
    await setRefund({ _id: refund._id }, update);
    return { status: 'uncertain', refund: await RefundTransaction.findById(refund._id).catch(() => refund) };
  }
}

/**
 * Handles AUTO_REFUND_STATUS_WEBHOOK. Automatic refunds are initiated by
 * Cashfree itself (no merchant refund_id of ours), so the signature-verified
 * webhook payload is the source of truth. The official payload structure is:
 *
 *   data.auto_refund: {
 *     cf_refund_id, cf_payment_id, order_id, refund_amount,
 *     refund_currency, refund_status, refund_type
 *   }
 *
 * with refund_status SUCCESS on completion. Legacy deliveries that nested
 * the same fields under data.refund remain supported. The order must exist
 * and the refund amount/currency must match the order before anything is
 * recorded; a missing or non-INR refund_currency is never assumed to be INR
 * and always goes to manual review, as does any amount mismatch.
 */
export async function recordGatewayAutoRefund({ payload, source = 'webhook' }) {
  // Official structure: data.auto_refund. Legacy: data.refund. Direct
  // object: the auto refund fields themselves.
  const refundData = payload?.auto_refund || payload?.refund || payload || {};
  const orderNo = String(refundData.order_id || '');
  const cfRefundId = String(refundData.cf_refund_id || '');
  const cfPaymentId = String(refundData.cf_payment_id || refundData.payment_id || '');
  const merchantRefundId = String(refundData.refund_id || '');
  const status = String(refundData.refund_status || '').toUpperCase();
  const refundType = String(refundData.refund_type || '').toUpperCase();
  const amountPaise = parseAmountToPaise(refundData.refund_amount);
  const currencyRaw = String(refundData.refund_currency ?? '').trim();
  const currency = currencyRaw ? currencyRaw.toUpperCase() : '';
  if (!orderNo || !cfRefundId) return { status: 'ignored', reason: 'auto refund payload missing order_id or cf_refund_id' };

  const order = await Order.findOne({ orderNo });
  if (!order) return { status: 'order_not_found' };

  // STRICT financial verification: required gateway currency information
  // must be present and consistent. Missing currency is never assumed INR.
  const amountMismatch = amountPaise === null || amountPaise !== Number(order.totalPaise);
  const currencyMissing = !currency;
  const currencyMismatch = Boolean(currency) && currency !== 'INR';
  if (amountMismatch || currencyMissing || currencyMismatch) {
    const reasonParts = [];
    if (amountMismatch) reasonParts.push('amount does not match order');
    if (currencyMissing) reasonParts.push('refund_currency missing');
    if (currencyMismatch) reasonParts.push(`refund_currency ${currency} is not INR`);
    const internalRefundId = `AUTO-${merchantRefundId || cfRefundId}`;
    const flagged = await RefundTransaction.findOneAndUpdate(
      { internalRefundId },
      {
        $setOnInsert: { internalRefundId, orderId: order._id, orderNumber: orderNo, customerId: order.retailer || null, amountPaise: amountPaise || 0, reason: 'Automatic refund by payment gateway', status: 'requested' },
        $set: { cashfreeRefundId: cfRefundId, ...(cfPaymentId ? { cashfreePaymentId: cfPaymentId } : {}), status: 'manual_review', failureReason: `auto refund ${reasonParts.join('; ')}`, lastCheckedAt: new Date() },
      },
      { upsert: true, returnDocument: 'after' },
    ).catch(() => null);
    await recordPaymentAudit({ entity: 'refund', entityRef: internalRefundId, action: 'auto_refund_manual_review', to: 'manual_review', amountPaise: amountPaise || 0, source, details: `gateway amount ${refundData.refund_amount} ${currencyRaw || 'currency missing'}` });
    await notifyAdminsOfRefundEvent(order, {
      title: 'Automatic refund needs review',
      body: `Cashfree issued an automatic refund of ${refundData.refund_amount || '?'} for order ${orderNo} with incomplete or inconsistent financial details (${reasonParts.join('; ')}). Manual review required.`,
      type: 'refund_attention', dedupeKey: `auto_refund_mismatch:${internalRefundId}`,
    }).catch(() => {});
    return { status: 'manual_review', refund: flagged };
  }

  const payment = await PaymentTransaction.findOne({ internalOrderId: order._id, paymentStatus: 'payment_success' }).catch(() => null);
  const internalRefundId = `AUTO-${merchantRefundId || cfRefundId}`;
  const txn = await RefundTransaction.findOneAndUpdate(
    { internalRefundId },
    {
      $setOnInsert: {
        internalRefundId, orderId: order._id, orderNumber: orderNo,
        customerId: order.retailer || null,
        paymentTransaction: payment?._id || null,
        amountPaise, reason: 'Automatic refund by payment gateway',
        status: 'requested', nextCheckAt: new Date(Date.now() + 5 * 60_000),
      },
      $set: { cashfreeRefundId: cfRefundId, ...(cfPaymentId ? { cashfreePaymentId: cfPaymentId } : {}), refundType, lastCheckedAt: new Date() },
    },
    { upsert: true, returnDocument: 'after' },
  );

  // Official terminal statuses: SUCCESS for completed automatic refunds
  // (AUTO_REFUNDED is accepted as a legacy terminal value).
  if (!['SUCCESS', 'AUTO_REFUNDED'].includes(status)) {
    // Not terminal yet — status reconciliation will keep checking.
    return { status: 'pending', refund: txn };
  }

  const updated = await setRefund({ _id: txn._id, status: { $in: ['requested', 'refund_pending'] } }, { status: 'success', completedAt: new Date(), lastCheckedAt: new Date(), failureReason: '' });
  if (!updated) {
    return { status: 'success', refund: await RefundTransaction.findById(txn._id).catch(() => txn) };
  }
  await recordPaymentAudit({ entity: 'refund', entityRef: internalRefundId, action: 'auto_refund_completed', to: 'success', amountPaise, source });
  await finalizeSuccessfulRefund(updated, {
    source,
    orderUpdate: {
      // Auto refunds credit the original payment source; record them on the
      // order so the refund management dashboard and reports stay complete.
      filter: { _id: order._id, 'returnRequest.status': { $in: ['none', 'refund_pending', 'received'] } },
      set: {
        'returnRequest.status': 'refunded',
        'returnRequest.reason': order.returnRequest?.status && order.returnRequest.status !== 'none' ? order.returnRequest.reason : 'Automatic refund by payment gateway',
        'returnRequest.requestedAt': order.returnRequest?.requestedAt || new Date(),
        'returnRequest.refundMethod': 'online',
        'returnRequest.refundedAt': new Date(),
        'returnRequest.refundReference': cfRefundId,
        'returnRequest.refundAmountPaise': amountPaise,
      },
    },
  });
  return { status: 'success', refund: updated };
}
