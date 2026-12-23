import { Order } from '../models.js';
import { PaymentTransaction, RefundTransaction, recordPaymentAudit } from './models.js';
import { createCashfreeClient, CashfreeError } from './cashfree-client.js';
import { rupeesString } from './verification-service.js';
import { recordFinancialEvent } from '../finance.js';
import { notifyCustomerOfReturnUpdate, notifyAdminsOfRefundEvent } from '../notifications.js';

// Cashfree refund lifecycle. A refund is only marked successful after the
// gateway confirms it; submissions that time out stay pending and are
// reconciled by checking the original refund_id before any retry.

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
 * internalRefundId, capped at the captured payment amount, and never
 * double-submitted because the pending row is created before the call and
 * reconciliation always checks the original refund status first.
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
    const updated = await setRefund({ _id: refund._id }, {
      status: 'refund_pending',
      cashfreeRefundId: String(data?.cf_refund_id || data?.refund_id || internalRefundId),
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

// Refreshes a refund from Cashfree. Only a gateway-confirmed refund is marked
// successful, and the order return state is updated together with it.
export async function refreshRefundStatus({ refundId, client = createCashfreeClient() }) {
  const refund = typeof refundId === 'string'
    ? await RefundTransaction.findOne({ $or: [{ internalRefundId: refundId }, { cashfreeRefundId: refundId }] })
    : refundId;
  if (!refund) return { status: 'not_found' };
  if (refund.status === 'success' || refund.status === 'failed') return { status: refund.status, refund };

  const gatewayRefundId = refund.cashfreeRefundId || refund.internalRefundId;
  try {
    const data = await client.getRefund(gatewayRefundId);
    const status = String(data?.refund_status || data?.status || '').toUpperCase();
    const lastCheckedAt = new Date();
    if (status === 'SUCCESS') {
      const updated = await setRefund({ _id: refund._id }, { status: 'success', completedAt: new Date(), lastCheckedAt, failureReason: '' });
      const completedOrder = await Order.findOneAndUpdate(
        { _id: refund.orderId, 'returnRequest.status': { $in: ['refund_pending', 'received'] }, 'returnRequest.refundMethod': { $in: ['online', 'upi'] } },
        { $set: { 'returnRequest.status': 'refunded', 'returnRequest.refundedAt': new Date(), 'returnRequest.refundReference': refund.cashfreeRefundId || refund.internalRefundId, 'returnRequest.refundAmountPaise': refund.amountPaise } },
        { returnDocument: 'after' },
      );
      await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'refund_completed', from: 'refund_pending', to: 'success', amountPaise: refund.amountPaise, source: 'reconciliation' });
      // Financial ledger entry — idempotent so webhook + reconciliation never double-count.
      await recordFinancialEvent({
        transactionId: `fin-${refund.internalRefundId}-success`,
        idempotencyKey: `online_refund_completed:${refund.internalRefundId}`,
        transactionType: 'online_refund_completed',
        orderId: refund.orderId, orderNumber: refund.orderNumber,
        paymentMethod: 'upi', refundMethod: 'online',
        amountPaise: refund.amountPaise,
        gatewayReference: String(refund.cashfreeRefundId || ''),
        refundReference: String(refund.cashfreeRefundId || refund.internalRefundId),
        occurredAt: new Date(),
      }).catch(() => {});
      if (completedOrder) {
        await notifyCustomerOfReturnUpdate(completedOrder, {
          title: 'Refund successful',
          body: `Your refund of ₹${(refund.amountPaise / 100).toFixed(2)} for order ${completedOrder.orderNo} has been successfully processed. Bank credit time may vary.`,
          type: 'refund_successful', amountPaise: refund.amountPaise,
          refundReference: refund.cashfreeRefundId || refund.internalRefundId,
          dedupeKey: `refund_success:${refund.internalRefundId}`,
        }).catch((e) => console.error('Refund success customer notification failed:', e.message));
        await notifyAdminsOfRefundEvent(completedOrder, {
          title: 'Refund successful',
          body: `Cashfree confirmed a successful refund of ₹${(refund.amountPaise / 100).toFixed(2)} for order ${completedOrder.orderNo}.`,
          type: 'refund_successful', amountPaise: refund.amountPaise,
          refundReference: refund.cashfreeRefundId || refund.internalRefundId,
          dedupeKey: `refund_success:${refund.internalRefundId}`,
        }).catch((e) => console.error('Refund success admin notification failed:', e.message));
      }
      return { status: 'success', refund: updated };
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
    const attempts = (refund.reconciliationAttempts || 0) + 1;
    const backoff = Math.min(2 * 60_000 * 2 ** attempts, 60 * 60_000);
    const update = { lastCheckedAt: new Date(), nextCheckAt: new Date(Date.now() + backoff), reconciliationAttempts: attempts };
    if (error instanceof CashfreeError && error.kind === 'not-found' && attempts >= 3) {
      update.status = 'manual_review';
      update.failureReason = 'refund not found at gateway';
    }
    await setRefund({ _id: refund._id }, update);
    return { status: 'uncertain', refund: await RefundTransaction.findById(refund._id) };
  }
}
