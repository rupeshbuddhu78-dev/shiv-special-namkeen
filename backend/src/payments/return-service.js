import { randomBytes } from 'node:crypto';
import { Order } from '../models.js';
import { FinancialTransaction } from '../models.js';
import { PaymentTransaction, RefundTransaction, recordPaymentAudit } from './models.js';
import { requestGatewayRefund } from './refunds.js';
import { createCashfreeClient } from './cashfree-client.js';
import { recordFinancialEvent } from '../finance.js';
import { notifyCustomerOfReturnUpdate, notifyAdminsOfRefundEvent } from '../notifications.js';

// Return and refund workflow service. The refund method is always derived on
// the backend from the original verified payment — never from client input:
//   verified online payment   -> original-source Cashfree refund ('online')
//   confirmed COD collection  -> manual cash refund ('cash')
//   anything uncertain        -> 'manual_review' (never auto-converted to cash)

export const ONLINE_REFUND_METHODS = ['online', 'upi']; // 'upi' is the legacy value

export function isOnlineRefund(refundMethod) {
  return ONLINE_REFUND_METHODS.includes(String(refundMethod || ''));
}

/**
 * Determines the refund method from the original payment record:
 *   verified online payment       -> 'online' (original-source Cashfree refund)
 *   confirmed COD cash collection -> 'cash' (manual cash refund)
 *   online payment with missing verification -> 'manual_review'
 *   unknown payment method        -> 'manual_review'
 * An uncertain online transaction is NEVER automatically converted into a
 * cash refund; legacy paid orders are resolved safely through gateway
 * reconciliation (see the reconciliation worker's manual-review recovery).
 */
export async function detectRefundMethod(order) {
  const method = String(order.paymentMethod || '').toLowerCase();
  if (method === 'cod') return 'cash';
  if (method === 'upi') {
    const verified = await PaymentTransaction.findOne(
      { internalOrderId: order._id, paymentStatus: 'payment_success' },
    ).sort({ verifiedAt: -1 }).lean();
    return verified ? 'online' : 'manual_review';
  }
  return 'manual_review';
}

/** Server-calculated eligible refund amount (integer paise). */
export function eligibleRefundPaise(order) {
  const total = Number(order.totalPaise || 0);
  return Math.max(0, Math.min(total, total));
}

export function generateRefundReference(prefix = 'CRN') {
  const stamp = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${prefix}-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function returnEvent(status, note = '', by = null) {
  return { status, note: String(note || '').slice(0, 300), by: by || null, at: new Date() };
}

/**
 * Initiates the original-source Cashfree refund after an admin confirms
 * product receipt. Idempotent: a refund already requested for the order is
 * never submitted twice (RefundTransaction lifecycle guarantees this).
 */
export async function initiateOnlineRefundForReturn({ order, actorId, reason = 'Return received', ledger = recordFinancialEvent, client = createCashfreeClient() }) {
  const refundId = `RET${String(order._id).replace(/[^a-zA-Z0-9]/g, '').slice(-20)}`;
  const result = await requestGatewayRefund({
    order, actorId, reason, internalRefundId: refundId, client,
  });
  if (result.status === 'error') return result;

  const refund = result.refund;
  const reference = refund?.cashfreeRefundId || refund?.internalRefundId || refundId;
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, 'returnRequest.status': { $in: ['received', 'refund_pending'] } },
    {
      $set: {
        'returnRequest.status': 'refund_pending',
        'returnRequest.refundInitiatedAt': new Date(),
        'returnRequest.refundReference': reference,
        'returnRequest.refundAmountPaise': refund?.amountPaise || order.totalPaise,
        'returnRequest.processedBy': actorId,
      },
      $push: { 'returnRequest.events': returnEvent('refund_pending', 'Online refund initiated to original payment source', actorId) },
    },
    { returnDocument: 'after' },
  );
  await ledger({
    transactionId: `fin-${refundId}`,
    idempotencyKey: `online_refund_initiated:${refundId}`,
    transactionType: 'online_refund_initiated',
    orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
    paymentMethod: 'upi', refundMethod: 'online',
    amountPaise: refund?.amountPaise || order.totalPaise,
    gatewayReference: String(refund?.cashfreeRefundId || ''),
    refundReference: reference, processedBy: actorId,
  }).catch(() => {});
  if (updated) {
    notifyCustomerOfReturnUpdate(updated, {
      title: 'Refund initiated',
      body: `Your refund of ₹${((refund?.amountPaise || order.totalPaise) / 100).toFixed(2)} has been initiated to your original payment method.`,
      type: 'refund_initiated', amountPaise: refund?.amountPaise || order.totalPaise,
    }).catch((e) => console.error('Refund-initiated customer notification failed:', e.message));
    notifyAdminsOfRefundEvent(updated, {
      title: 'Online refund initiated',
      body: `Automatic refund of ₹${((refund?.amountPaise || order.totalPaise) / 100).toFixed(2)} initiated for order ${updated.orderNo}.`,
      type: 'refund_initiated', amountPaise: refund?.amountPaise || order.totalPaise,
    }).catch((e) => console.error('Refund-initiated admin notification failed:', e.message));
  }
  return { status: 'pending', refund, order: updated || order };
}

/**
 * Actual COD cash collection must be verified before a cash refund is
 * permitted. Verification is an explicit collection confirmation (delivery
 * workflow) or an existing recorded cash-collection ledger entry. Legacy
 * orders without any collection record are NEVER assumed collected.
 */
export async function isCodCollectionConfirmed(order) {
  if (String(order.paymentMethod || '').toLowerCase() !== 'cod') return true;
  if (order.cashCollection?.confirmed === true) return true;
  const recorded = await FinancialTransaction.findOne({ idempotencyKey: `cod_payment_collected:${order._id}` }).catch(() => null);
  return Boolean(recorded);
}

/**
 * Confirms a manual cash refund after an authorised admin verifies that cash
 * was actually handed over. A COD cash refund additionally requires verified
 * cash collection. Atomic status guard makes duplicate confirmations
 * impossible, records the administrator, amount, timestamp, optional note and
 * a unique refund reference, and writes the financial ledger entry.
 */
export async function confirmCashRefund({ order, adminId, note = '', ledger = recordFinancialEvent }) {
  const collectionConfirmed = await isCodCollectionConfirmed(order);
  if (!collectionConfirmed) {
    await recordPaymentAudit({
      entity: 'refund', entityRef: order.orderNo || String(order._id), action: 'cod_collection_unverified',
      to: 'manual_review', amountPaise: order.returnRequest?.refundAmountPaise || order.totalPaise,
      source: 'refund', actorId: adminId, details: 'Cash refund blocked: COD cash collection was never confirmed',
    }).catch(() => {});
    return { status: 'conflict', code: 'COD_COLLECTION_UNVERIFIED', reason: 'COD cash collection has not been confirmed for this order. Confirm the cash collection before refunding.' };
  }
  const reference = order.returnRequest?.refundReference || generateRefundReference('CRN');
  const amountPaise = order.returnRequest?.refundAmountPaise || order.totalPaise;
  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      'returnRequest.status': { $in: ['received', 'refund_pending'] },
      'returnRequest.refundMethod': 'cash',
    },
    {
      $set: {
        'returnRequest.status': 'paid',
        'returnRequest.refundedAt': new Date(),
        'returnRequest.refundReference': reference,
        'returnRequest.refundAmountPaise': amountPaise,
        'returnRequest.processedBy': adminId,
        ...(note ? { 'returnRequest.adminNote': String(note).slice(0, 300) } : {}),
      },
      $push: { 'returnRequest.events': returnEvent('paid', note ? `Cash refund confirmed: ${note}` : 'Cash refund confirmed', adminId) },
    },
    { returnDocument: 'after' },
  );
  if (!updated) return { status: 'conflict', reason: 'This cash refund was already confirmed or is not awaiting a cash refund.' };
  await ledger({
    transactionId: `fin-${reference}`,
    idempotencyKey: `cash_refund_completed:${updated._id}`,
    transactionType: 'cash_refund_completed',
    orderId: updated._id, orderNumber: updated.orderNo, customerId: updated.retailer,
    paymentMethod: 'cod', refundMethod: 'cash',
    amountPaise, refundReference: reference, processedBy: adminId,
  }).catch(() => {});
  notifyCustomerOfReturnUpdate(updated, {
    title: 'Cash refund completed',
    body: `Your cash refund of ₹${(amountPaise / 100).toFixed(2)} has been marked as paid.`,
    type: 'cash_refund_completed', amountPaise, refundReference: reference,
  }).catch((e) => console.error('Cash-refund customer notification failed:', e.message));
  notifyAdminsOfRefundEvent(updated, {
    title: 'Cash refund completed',
    body: `Cash refund of ₹${(amountPaise / 100).toFixed(2)} for order ${updated.orderNo} was marked as paid.`,
    type: 'cash_refund_completed', amountPaise, refundReference: reference,
  }).catch((e) => console.error('Cash-refund admin notification failed:', e.message));
  return { status: 'success', order: updated, refundReference: reference, amountPaise };
}

/**
 * Pre-delivery cancellation refund for verified online payments. The gateway
 * refund is initiated automatically to the original payment source; stock and
 * coupon eligibility are restored exactly once by the caller.
 */
export async function refundCancelledOrder({ order, actorId, reason = 'Order cancelled before dispatch', client = createCashfreeClient() }) {
  const method = await detectRefundMethod(order);
  if (method !== 'online') {
    return { status: 'skipped', reason: method === 'manual_review' ? 'No verified online payment record for this order; refund requires manual financial review.' : 'No verified online payment for this order' };
  }
  const existing = await Order.findOne({
    _id: order._id,
    'returnRequest.status': { $in: ['refund_pending', 'refunded', 'paid'] },
  }).lean();
  if (existing) return { status: 'skipped', reason: 'Refund already recorded for this order' };
  const refundId = `CAN${String(order._id).replace(/[^a-zA-Z0-9]/g, '').slice(-20)}`;
  const result = await requestGatewayRefund({ order, actorId, reason, internalRefundId: refundId, client });
  if (result.status === 'error') return result;
  const refund = result.refund;
  const reference = refund?.cashfreeRefundId || refund?.internalRefundId || refundId;
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, 'returnRequest.status': 'none' },
    {
      $set: {
        'returnRequest.status': 'refund_pending',
        'returnRequest.reason': reason,
        'returnRequest.requestedAt': new Date(),
        'returnRequest.refundMethod': 'online',
        'returnRequest.refundAmountPaise': refund?.amountPaise || order.totalPaise,
        'returnRequest.refundInitiatedAt': new Date(),
        'returnRequest.refundReference': reference,
        'returnRequest.processedBy': actorId,
      },
      $push: { 'returnRequest.events': returnEvent('refund_pending', 'Pre-dispatch cancellation refund to original payment source', actorId) },
    },
    { returnDocument: 'after' },
  );
  await recordFinancialEvent({
    transactionId: `fin-${refundId}`,
    idempotencyKey: `online_refund_initiated:${refundId}`,
    transactionType: 'online_refund_initiated',
    orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
    paymentMethod: 'upi', refundMethod: 'online',
    amountPaise: refund?.amountPaise || order.totalPaise,
    gatewayReference: String(refund?.cashfreeRefundId || ''),
    refundReference: reference, processedBy: actorId,
  }).catch(() => {});
  if (updated) {
    notifyCustomerOfReturnUpdate(updated, {
      title: 'Refund initiated',
      body: `Your cancelled order ${updated.orderNo} will be refunded ₹${((refund?.amountPaise || order.totalPaise) / 100).toFixed(2)} to your original payment method.`,
      type: 'refund_initiated', amountPaise: refund?.amountPaise || order.totalPaise,
    }).catch(() => {});
    notifyAdminsOfRefundEvent(updated, {
      title: 'Cancellation refund initiated',
      body: `Automatic refund of ₹${((refund?.amountPaise || order.totalPaise) / 100).toFixed(2)} initiated for cancelled order ${updated.orderNo}.`,
      type: 'refund_initiated', amountPaise: refund?.amountPaise || order.totalPaise,
    }).catch(() => {});
  }
  return { status: 'pending', refund, order: updated || order };
}

export { RefundTransaction };
