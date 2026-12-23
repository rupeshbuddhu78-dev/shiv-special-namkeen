import { FinancialTransaction } from './models.js';
import { Order } from './models.js';
import { PaymentTransaction, RefundTransaction } from './payments/models.js';

// Financial ledger and reporting. All money is integer paise, stored in UTC
// and converted to Asia/Kolkata boundaries for business reports.

/**
 * Records a financial event exactly once. Unique idempotencyKey guarantees no
 * duplicate ledger entries even when webhooks and reconciliation overlap.
 */
export async function recordFinancialEvent(entry) {
  const payload = {
    transactionId: String(entry.transactionId || `fin-${randomId()}`),
    orderId: entry.orderId || null,
    orderNumber: String(entry.orderNumber || ''),
    customerId: entry.customerId || null,
    transactionType: entry.transactionType,
    paymentMethod: String(entry.paymentMethod || ''),
    refundMethod: String(entry.refundMethod || ''),
    amountPaise: Math.max(0, Math.round(Number(entry.amountPaise || 0))),
    currency: 'INR',
    transactionStatus: String(entry.transactionStatus || 'completed'),
    gatewayReference: String(entry.gatewayReference || ''),
    refundReference: String(entry.refundReference || ''),
    processedBy: entry.processedBy || null,
    occurredAt: entry.occurredAt || new Date(),
    idempotencyKey: String(entry.idempotencyKey),
    auditReference: String(entry.auditReference || ''),
  };
  try {
    return await FinancialTransaction.create(payload);
  } catch (error) {
    if (error?.code === 11000) return null; // already recorded — idempotent
    throw error;
  }
}

function randomId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// ---------------------------------------------------------------------------
// Asia/Kolkata day ranges. Database timestamps stay UTC; report boundaries
// are computed in IST (+05:30) without external timezone libraries.
// ---------------------------------------------------------------------------
const IST_OFFSET_MINUTES = 330;

function istDate(y, m, d, h = 0, min = 0, s = 0, ms = 0) {
  return new Date(Date.UTC(y, m - 1, d, h, min, s, ms) - IST_OFFSET_MINUTES * 60_000);
}

function istParts(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MINUTES * 60_000);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() + 1, d: shifted.getUTCDate() };
}

export function istDayRange(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '').trim());
  if (!match) return null;
  const [, y, m, d] = match;
  return { $gte: istDate(+y, +m, +d), $lt: istDate(+y, +m, +d + 1) };
}

export function istMonthStart(date = new Date()) {
  const { y, m } = istParts(date);
  return istDate(y, m, 1);
}

export function istDayStart(date = new Date()) {
  const { y, m, d } = istParts(date);
  return istDate(y, m, d);
}

/** Preset date ranges in Asia/Kolkata used by refund and finance reports. */
export function presetRange(preset) {
  const now = new Date();
  const { y, m, d } = istParts(now);
  switch (String(preset || '').toLowerCase()) {
    case 'today': return { $gte: istDayStart(now), $lt: new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000) };
    case 'yesterday': return { $gte: istDate(y, m, d - 1), $lt: istDate(y, m, d) };
    case 'last7days': return { $gte: istDate(y, m, d - 6), $lt: new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000) };
    case 'last30days': return { $gte: istDate(y, m, d - 29), $lt: new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000) };
    case 'thisweek': return { $gte: istDate(y, m, d - ((new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000).getUTCDay() + 6) % 7)), $lt: new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000) };
    case 'thismonth': return { $gte: istMonthStart(now), $lt: new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000) };
    case 'lastmonth': return { $gte: istDate(y, m - 1, 1), $lt: istDate(y, m, 1) };
    case 'thisyear': return { $gte: istDate(y, 1, 1), $lt: new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000) };
    default: return null;
  }
}

export function customRange(from, to) {
  const range = {};
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(from || '').trim())) {
    const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
    range.$gte = istDate(+y, +m, +d);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(to || '').trim())) {
    const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
    range.$lt = istDate(+y, +m, +d + 1);
  }
  return Object.keys(range).length ? range : null;
}

/**
 * Finance summary. Collected revenue only counts verified online collections
 * and actually-collected COD payments; completed refunds are the sum of
 * gateway-confirmed online refunds plus admin-confirmed cash refunds.
 *
 *   Total Collected   = online collected + cash collected
 *   Completed Refunds = successful online refunds + confirmed cash refunds
 *   Net Collected     = Total Collected - Completed Refunds
 */
export async function financeSummary({ range = null, FinancialTransaction: FT = FinancialTransaction, PaymentTransaction: PT = PaymentTransaction, Order: O = Order } = {}) {
  const txnMatch = range ? { occurredAt: range } : {};
  const [ledger] = await FT.aggregate([
    { $match: txnMatch },
    { $group: {
      _id: null,
      onlineCollectedPaise: { $sum: { $cond: [{ $eq: ['$transactionType', 'online_payment_received'] }, '$amountPaise', 0] } },
      cashCollectedPaise: { $sum: { $cond: [{ $eq: ['$transactionType', 'cod_payment_collected'] }, '$amountPaise', 0] } },
      onlineRefundCompletedPaise: { $sum: { $cond: [{ $eq: ['$transactionType', 'online_refund_completed'] }, '$amountPaise', 0] } },
      cashRefundCompletedPaise: { $sum: { $cond: [{ $eq: ['$transactionType', 'cash_refund_completed'] }, '$amountPaise', 0] } },
    } },
  ]);
  const [refunds] = await FT.aggregate([
    { $match: txnMatch },
    { $group: {
      _id: null,
      pendingRefundPaise: { $sum: { $cond: [{ $eq: ['$transactionType', 'online_refund_initiated'] }, '$amountPaise', 0] } },
    } },
  ]);
  const [pendingOnlineRefunds] = await RefundTransaction.aggregate([
    { $match: { status: { $in: ['requested', 'refund_pending'] } } },
    { $group: { _id: null, amountPaise: { $sum: '$amountPaise' } } },
  ]);
  const [failedOnlineRefunds] = await RefundTransaction.aggregate([
    { $match: { status: { $in: ['failed', 'manual_review'] } } },
    { $group: { _id: null, amountPaise: { $sum: '$amountPaise' }, count: { $sum: 1 } } },
  ]);

  const onlineCollectedPaise = ledger?.onlineCollectedPaise || 0;
  const cashCollectedPaise = ledger?.cashCollectedPaise || 0;
  const onlineRefundCompletedPaise = ledger?.onlineRefundCompletedPaise || 0;
  const cashRefundCompletedPaise = ledger?.cashRefundCompletedPaise || 0;
  const totalCollectedPaise = onlineCollectedPaise + cashCollectedPaise;
  const totalCompletedRefundsPaise = onlineRefundCompletedPaise + cashRefundCompletedPaise;

  const [cod] = await O.aggregate([
    { $match: { paymentMethod: 'cod', status: { $nin: ['payment_pending', 'cancelled'] }, ...(range ? { deliveredAt: range } : {}) } },
    { $group: {
      _id: null,
      codOrdersCount: { $sum: 1 },
      codOutstandingPaise: { $sum: { $cond: [{ $ne: ['$status', 'delivered'] }, { $ifNull: ['$totalPaise', 0] }, 0] } },
      codDeliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
    } },
  ]);
  const [orders] = await O.aggregate([
    { $match: { status: { $ne: 'payment_pending' }, ...(range ? { createdAt: range } : {}) } },
    { $group: {
      _id: null,
      grossOrderValuePaise: { $sum: { $ifNull: ['$totalPaise', 0] } },
      orderCount: { $sum: 1 },
      confirmedSalesPaise: { $sum: { $cond: [{ $in: ['$status', ['confirmed', 'packed', 'assigned', 'dispatched', 'delivered']] }, { $ifNull: ['$totalPaise', 0] }, 0] } },
      cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
      returnedCount: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$returnRequest.reason', ''] } }, 0] }, 1, 0] } },
    } },
  ]);

  return {
    currency: 'INR',
    grossOrderValuePaise: orders?.grossOrderValuePaise || 0,
    orderCount: orders?.orderCount || 0,
    confirmedSalesPaise: orders?.confirmedSalesPaise || 0,
    onlineCollectedPaise,
    cashCollectedPaise,
    codOrdersCount: cod?.codOrdersCount || 0,
    codDeliveredCount: cod?.codDeliveredCount || 0,
    codOutstandingPaise: cod?.codOutstandingPaise || 0,
    cancelledOrders: orders?.cancelledCount || 0,
    returnedOrders: orders?.returnedCount || 0,
    pendingRefundPaise: pendingOnlineRefunds?.amountPaise || 0,
    pendingRefundCount: 0,
    successfulOnlineRefundPaise: onlineRefundCompletedPaise,
    completedCashRefundPaise: cashRefundCompletedPaise,
    failedRefundPaise: failedOnlineRefunds?.amountPaise || 0,
    failedRefundCount: failedOnlineRefunds?.count || 0,
    totalCollectedPaise,
    totalCompletedRefundsPaise,
    netCollectedPaise: totalCollectedPaise - totalCompletedRefundsPaise,
  };
}
