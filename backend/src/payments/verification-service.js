import { Order, Product, ScratchCoupon, User } from '../models.js';
import { PaymentTransaction, recordPaymentAudit } from './models.js';
import { createCashfreeClient, CashfreeError } from './cashfree-client.js';
import { createScratchCouponForOrder } from '../scratch-coupon-creation.js';
import { notifyAdminsOfNewOrder, notifyRetailerOfOrderUpdate, notifyCustomerOfReturnUpdate } from '../notifications.js';
import { recordFinancialEvent } from '../finance.js';
import { randomBytes } from 'node:crypto';

// Centralized payment verification and confirmation service. Every payment
// confirmation path (app verify, website verify, cancellation recovery,
// webhooks, background reconciliation, admin refresh) goes through
// confirmOnlinePayment, which trusts only Cashfree's own order status.

const TERMINAL_ORDER_STATUSES = ['FAILED', 'EXPIRED', 'CANCELLED'];
export const SESSION_REUSE_WINDOW_MS = 25 * 60 * 1000;

// Strict integer-paise parser for gateway amounts like "499.00".
// Never converts money through floating-point arithmetic.
export function parseAmountToPaise(value) {
  const raw = String(value ?? '').trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) return null;
  const paise = Number(match[1]) * 100 + (match[2] ? Number(match[2].padEnd(2, '0')) : 0);
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

export function rupeesString(paise) {
  return (Math.round(paise) / 100).toFixed(2);
}

async function fireAdminNotification(order) {
  try {
    const retailer = order.retailer && typeof order.retailer === 'object'
      ? order.retailer
      : await User.findById(order.retailer).select('name').lean();
    const result = await notifyAdminsOfNewOrder(order, retailer?.name);
    if (!result.sent && result.reason) console.warn(`Order push not sent: ${result.reason}`);
  } catch (error) {
    // Payment success stays recorded even if notification delivery fails.
    console.error('Order push failed:', error.message);
  }
}

function errorIs(error, kind) {
  return error instanceof CashfreeError && error.kind === kind;
}

async function markTransaction(query, update) {
  try {
    await PaymentTransaction.updateOne(query, update);
  } catch (error) {
    console.error('Payment transaction update failed:', error.message);
  }
}

async function scheduleRecheck(orderOrId, { attempts = 0, reason = '' } = {}) {
  const internalOrderId = orderOrId?._id ?? orderOrId;
  await markTransaction({ internalOrderId, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } }, {
    $set: { lastCheckedAt: new Date(), nextCheckAt: new Date() },
    $inc: { reconciliationAttempts: attempts },
    ...(reason ? { failureReason: reason.slice(0, 300) } : {}),
  });
}

// Creates or safely reuses a Cashfree order session for a pending order.
export async function ensurePaymentSession({ order, customerId, customerName, customerPhone, returnUrl, client = createCashfreeClient() }) {
  const reusable = await PaymentTransaction.findOne({
    internalOrderId: order._id,
    paymentStatus: { $in: ['payment_pending', 'payment_processing'] },
    paymentSessionId: { $ne: '' },
    createdAt: { $gt: new Date(Date.now() - SESSION_REUSE_WINDOW_MS) },
  }).sort({ createdAt: -1 }).lean();
  if (reusable?.cashfreeOrderId && reusable?.paymentSessionId) {
    return { paymentSessionId: reusable.paymentSessionId, cashfreeOrderId: reusable.cashfreeOrderId, reused: true };
  }
  const payload = {
    order_id: order.orderNo,
    order_amount: rupeesString(order.totalPaise),
    order_currency: 'INR',
    customer_details: {
      customer_id: String(customerId),
      customer_name: String(customerName || 'Customer').slice(0, 100),
      customer_phone: String(customerPhone || '').slice(0, 20),
    },
    ...(returnUrl ? { order_meta: { return_url: returnUrl } } : {}),
  };
  const data = await client.createOrder(payload);
  if (!data?.payment_session_id) throw new CashfreeError('Cashfree did not return a payment session', { kind: 'gateway' });
  const idempotencyKey = randomBytes(18).toString('hex');
  try {
    await PaymentTransaction.create({
      internalOrderId: order._id,
      orderNumber: order.orderNo,
      customerId,
      cashfreeOrderId: order.orderNo,
      paymentSessionId: data.payment_session_id,
      amountPaise: order.totalPaise,
      currency: 'INR',
      paymentMethod: 'upi',
      paymentStatus: 'payment_pending',
      idempotencyKey,
      source: 'session',
      nextCheckAt: new Date(Date.now() + 60_000),
    });
  } catch (error) {
    if (error?.code !== 11000) console.error('Payment transaction create failed:', error.message);
  }
  await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'session_created', to: 'payment_pending', amountPaise: order.totalPaise, source: 'session' });
  return { paymentSessionId: data.payment_session_id, cashfreeOrderId: order.orderNo, reused: false };
}

// Best-effort lookup of successful gateway payments for an order. Used to
// detect multiple successful payments that need manual reconciliation.
async function fetchSuccessfulGatewayPayments(orderNo, client) {
  try {
    const data = await client.request(`/orders/${encodeURIComponent(orderNo)}/payments`);
    const payments = Array.isArray(data) ? data : (data?.payments || []);
    return payments.filter((p) => String(p?.payment_status || p?.status || '').toUpperCase() === 'SUCCESS');
  } catch {
    return [];
  }
}

async function flagDuplicatePayments(order, detectedPaymentId, client) {
  const payments = await fetchSuccessfulGatewayPayments(order.orderNo, client);
  const ids = payments.map((p) => String(p?.cf_payment_id || p?.payment_id || '')).filter(Boolean);
  if (ids.length <= 1 && !detectedPaymentId) return;
  const knownIds = [...new Set([detectedPaymentId, ...ids].filter(Boolean))];
  if (knownIds.length <= 1) return;
  await recordPaymentAudit({
    entity: 'payment', entityRef: order.orderNo, action: 'duplicate_payment_detected',
    to: 'manual_review', amountPaise: order.totalPaise, source: 'verification',
    details: `Multiple successful payments: ${knownIds.join(', ')}`,
  });
  await markTransaction({ internalOrderId: order._id, paymentStatus: 'payment_success' }, { $set: { reconciliationStatus: 'manual_review' } });
}

/**
 * Verifies a payment directly with Cashfree and confirms the order exactly
 * once. Resolves with one of:
 *  - confirmed | already_confirmed | not_found | not_paid | mismatch
 *  - uncertain (gateway unreachable — keep pending, never fail the order)
 *  - failed | expired | cancelled (definitive terminal outcomes)
 */
export async function confirmOnlinePayment({ orderId, orderNumber, actorId = null, source = 'verify', gatewayPaymentId = '', client = createCashfreeClient() }) {
  const query = orderId ? { _id: orderId, paymentMethod: 'upi' } : { orderNo: orderNumber, paymentMethod: 'upi' };
  const order = await Order.findOne(query);
  if (!order) return { status: 'not_found' };
  if (order.status !== 'payment_pending') {
    return { status: 'already_confirmed', order, orderNo: order.orderNo, paymentStatus: order.status === 'cancelled' ? 'CANCELLED' : 'PAID' };
  }

  let data;
  try {
    data = await client.getOrder(order.orderNo);
  } catch (error) {
    if (errorIs(error, 'not-found')) return { status: 'expired', order, paymentStatus: 'NOT_FOUND' };
    if (error instanceof CashfreeError) {
      if (error.uncertain) {
        await scheduleRecheck(order, { reason: `gateway ${error.kind}` });
        return { status: 'uncertain', order, orderNo: order.orderNo, message: `Payment is still being verified (pending). Please do not pay again.` };
      }
      if (errorIs(error, 'auth')) {
        console.error('Cashfree verification authentication rejected by provider', { environment: error.status });
        return { status: 'uncertain', order, orderNo: order.orderNo, message: 'Payment gateway credentials were rejected. Payment status is being retried.' };
      }
      return { status: 'uncertain', order, orderNo: order.orderNo, message: 'Payment is still being verified (pending). Please do not pay again.' };
    }
    throw error;
  }

  const gatewayStatus = String(data.order_status || '').toUpperCase();
  if (gatewayStatus !== 'PAID') {
    if (TERMINAL_ORDER_STATUSES.includes(gatewayStatus)) {
      return { status: gatewayStatus.toLowerCase(), order, orderNo: order.orderNo, paymentStatus: gatewayStatus };
    }
    await markTransaction({ internalOrderId: order._id, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } }, { $set: { lastCheckedAt: new Date(), gatewayStatus } });
    return { status: 'not_paid', order, orderNo: order.orderNo, paymentStatus: gatewayStatus || 'ACTIVE' };
  }

  const paidPaise = parseAmountToPaise(data.order_amount);
  if (paidPaise === null || paidPaise !== order.totalPaise || String(data.order_currency || '').toUpperCase() !== 'INR') {
    await markTransaction({ internalOrderId: order._id, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } }, { $set: { reconciliationStatus: 'manual_review', failureReason: 'amount_or_currency_mismatch' } });
    await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'amount_mismatch', to: 'manual_review', amountPaise: order.totalPaise, source, details: `gateway amount ${data.order_amount} ${data.order_currency}` });
    return { status: 'mismatch', order, orderNo: order.orderNo, paymentStatus: gatewayStatus };
  }

  // Atomic guard: exactly one caller transitions payment_pending -> confirmed
  // and runs the business side effects. Concurrent calls get null here.
  const paidOrder = await Order.findOneAndUpdate(
    { _id: order._id, paymentMethod: 'upi', status: 'payment_pending' },
    {
      $set: { status: 'confirmed' },
      $push: { statusHistory: { status: 'confirmed', note: 'Payment verified and order auto-confirmed', changedBy: actorId, at: new Date() } },
    },
    { returnDocument: 'after' },
  );
  if (!paidOrder) {
    const refreshed = await Order.findOne({ _id: order._id });
    return { status: 'already_confirmed', order: refreshed, orderNo: refreshed?.orderNo, paymentStatus: 'PAID' };
  }

  const payments = await fetchSuccessfulGatewayPayments(order.orderNo, client);
  const ids = payments.map(p => String(p.cf_payment_id || p.payment_id || '')).filter(Boolean);
  const confirmedPaymentId = ids.includes(String(gatewayPaymentId)) ? String(gatewayPaymentId)
    : ids[0] || gatewayPaymentId || '';
  await markTransaction(
    { internalOrderId: order._id, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } },
    {
      $set: {
        paymentStatus: 'payment_success', gatewayStatus, verifiedAt: new Date(), paymentCompletedAt: new Date(),
        lastCheckedAt: new Date(), reconciliationStatus: 'reconciled', failureReason: '',
        ...(confirmedPaymentId ? { cashfreePaymentId: confirmedPaymentId } : {}),
      },
    },
  );
  await flagDuplicatePayments(order, confirmedPaymentId, client);
  await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'payment_confirmed', from: 'payment_pending', to: 'payment_success', amountPaise: order.totalPaise, source, actorId });
  // Financial ledger: verified online collection, recorded exactly once.
  await recordFinancialEvent({
    transactionId: `fin-pay-${order._id}-${confirmedPaymentId || 'gateway'}`,
    idempotencyKey: `online_payment_received:${order._id}:${confirmedPaymentId || 'gateway'}`,
    transactionType: 'online_payment_received',
    orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
    paymentMethod: 'upi', amountPaise: order.totalPaise,
    gatewayReference: confirmedPaymentId, occurredAt: new Date(),
  }).catch((error) => console.error('Payment ledger entry failed:', error.message));

  // Business side effects run exactly once thanks to the atomic guard above
  // and idempotent upserts below. They are failures-tolerant: the payment
  // success stays recorded even if a side effect errors.
  let scratchCoupon = null;
  try {
    scratchCoupon = await createScratchCouponForOrder(paidOrder);
    if (paidOrder.couponCode?.startsWith('SCRATCH-')) {
      await ScratchCoupon.updateOne({ code: paidOrder.couponCode, reservedOrder: paidOrder._id, usedAt: null }, { $set: { usedAt: new Date(), reservedOrder: null } });
    }
  } catch (error) {
    console.error('Payment side effects failed:', error.message);
  }
  fireAdminNotification(paidOrder);
  notifyRetailerOfOrderUpdate(paidOrder, 'confirmed').catch(e => console.error('Payment alert failed:', e.message));

  return { status: 'confirmed', order: paidOrder, orderNo: paidOrder.orderNo, scratchCoupon, paymentStatus: gatewayStatus };
}

// Releases a payment-pending placeholder exactly once after a definitive
// unsuccessful outcome: restores stock, releases coupon reservations and
// marks the transaction terminal. Never called for uncertain statuses.
export async function releasePendingOrder({ order, terminalStatus, source, actorId = null }) {
  const deleted = await Order.findOneAndDelete({ _id: order._id, status: 'payment_pending', paymentMethod: 'upi' });
  if (!deleted) return { released: false };
  try {
    await Promise.all(deleted.items.map((item) => Product.updateOne(
      { _id: item.product },
      { $inc: { stockUnits: item.conversionUnits * item.quantity } },
    )));
    await ScratchCoupon.updateOne({ reservedOrder: deleted._id, usedAt: null }, { $set: { reservedOrder: null } });
  } catch (error) {
    console.error('Payment release side effects failed:', error.message);
  }
  const paymentStatus = terminalStatus === 'cancelled' ? 'payment_cancelled' : terminalStatus === 'expired' ? 'payment_expired' : 'payment_failed';
  await markTransaction({ internalOrderId: deleted._id, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } }, {
    $set: { paymentStatus, reconciliationStatus: 'reconciled', lastCheckedAt: new Date(), failureReason: `order ${terminalStatus}` },
  });
  await recordPaymentAudit({ entity: 'payment', entityRef: deleted.orderNo, action: 'payment_released', from: 'payment_pending', to: paymentStatus, amountPaise: deleted.totalPaise, source, actorId });
  notifyCustomerOfReturnUpdate(deleted, {
    type: paymentStatus, title: 'Payment ' + terminalStatus,
    body: 'Order ' + deleted.orderNo + ' was not confirmed.',
    dedupeKey: 'payment_released:' + deleted._id,
  }).catch(e => console.error('Payment status alert failed:', e.message));
  return { released: true, paymentStatus };
}

// Convenience wrapper used by the cancellation flow: confirm if PAID, keep
// pending when uncertain, release only on definitive terminal status.
export async function verifyAndReleasePending({ order, source, actorId = null, client = createCashfreeClient() }) {
  const result = await confirmOnlinePayment({ orderId: order._id, actorId, source, client });
  if (['confirmed', 'already_confirmed', 'not_paid', 'uncertain', 'mismatch', 'not_found'].includes(result.status)) return result;
  // failed | expired | cancelled
  const release = await releasePendingOrder({ order, terminalStatus: result.status, source, actorId });
  return { ...result, released: release.released };
}
