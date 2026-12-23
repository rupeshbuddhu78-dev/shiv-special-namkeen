import { Router } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { Order } from '../models.js';
import { PaymentTransaction, RefundTransaction, WebhookEvent, recordPaymentAudit } from './models.js';
import { confirmOnlinePayment, releasePendingOrder } from './verification-service.js';
import { refreshRefundStatus, recordGatewayAutoRefund } from './refunds.js';
import { createCashfreeClient } from './cashfree-client.js';

// Cashfree webhook endpoint. Mounted BEFORE the global JSON parser so the
// original raw body is preserved for HMAC signature verification. Auth is the
// verified gateway signature — never a customer JWT.
const router = Router();
router.use(express.raw({ type: () => true, limit: '64kb' }));

// Generous limits so legitimate gateway retries are never blocked.
const webhookLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many webhook deliveries' } });

// Official Cashfree webhook event names. Payment events carry the _WEBHOOK
// suffix (PAYMENT_SUCCESS_WEBHOOK, ...); legacy aliases without the suffix
// remain accepted so older configured deliveries keep working.
const PAYMENT_EVENT_ALIASES = Object.freeze({
  PAYMENT_SUCCESS_WEBHOOK: 'PAYMENT_SUCCESS',
  PAYMENT_FAILED_WEBHOOK: 'PAYMENT_FAILED',
  PAYMENT_USER_DROPPED_WEBHOOK: 'PAYMENT_USER_DROPPED',
});

// Official Cashfree refund webhook events.
const REFUND_WEBHOOK_TYPES = Object.freeze(['REFUND_STATUS_WEBHOOK', 'AUTO_REFUND_STATUS_WEBHOOK']);

const SUPPORTED_WEBHOOK_TYPES = Object.freeze([
  'PAYMENT_SUCCESS_WEBHOOK', 'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK',
  ...REFUND_WEBHOOK_TYPES,
  // Legacy aliases (pre-official-naming deliveries).
  'PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'PAYMENT_USER_DROPPED',
]);

// Bounded webhook processing retries before an event is parked for manual
// review. Applies to both live retry scheduling and reconciliation.
export const WEBHOOK_MAX_PROCESSING_ATTEMPTS = 5;

export function webhookRetryBackoffMs(attempts) {
  return Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 30 * 60_000);
}

// An event is considered successfully processed (and therefore never
// reprocessed) only when it completed processing without error. Legacy rows
// created before durable processing states used processedAt + empty error.
export function webhookEventSucceeded(event) {
  if (!event) return true; // cannot verify — never blindly reprocess
  if (event.processingStatus) return event.processingStatus === 'processed';
  return Boolean(event.processedAt) && !event.processingError;
}

export function verifyCashfreeSignature(rawBody, signature, timestamp, secret) {
  if (!rawBody || !signature || !timestamp || !secret) return false;
  // Cashfree delivers x-webhook-timestamp as a 13-digit MILLISECOND epoch
  // (e.g. 1766816400000). The original timestamp string must be used
  // unchanged in the HMAC; only the age check interprets it as milliseconds.
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  const age = Math.abs(Date.now() - ts);
  if (age > config.payments.webhookMaxAgeMs) return false; // replay/out-of-window rejection
  const expected = createHmac('sha256', secret).update(`${timestamp}${rawBody}`).digest('base64');
  const a = Buffer.from(String(signature));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sanitizePayload(parsed) {
  const data = parsed?.data || {};
  const order = data.order || {};
  const payment = data.payment || {};
  const refund = data.refund || {};
  // Official AUTO_REFUND_STATUS_WEBHOOK payload lives under data.auto_refund.
  const autoRefund = data.auto_refund || {};
  const str = (v) => String(v ?? '').slice(0, 200);
  return {
    type: String(parsed?.type || 'UNKNOWN').slice(0, 60),
    order: { order_id: str(order.order_id), order_status: str(order.order_status), order_amount: str(order.order_amount) },
    payment: { payment_id: str(payment.payment_id || payment.cf_payment_id), payment_status: str(payment.payment_status || payment.status) },
    refund: {
      refund_id: str(refund.refund_id),
      cf_refund_id: str(refund.cf_refund_id),
      refund_status: str(refund.refund_status || refund.status),
      order_id: str(refund.order_id),
      refund_amount: str(refund.refund_amount),
      refund_currency: str(refund.refund_currency),
    },
    auto_refund: {
      cf_refund_id: str(autoRefund.cf_refund_id),
      cf_payment_id: str(autoRefund.cf_payment_id),
      order_id: str(autoRefund.order_id),
      refund_amount: str(autoRefund.refund_amount),
      refund_currency: str(autoRefund.refund_currency),
      refund_status: str(autoRefund.refund_status),
      refund_type: str(autoRefund.refund_type),
    },
  };
}

/**
 * Gateway-initiated automatic refunds are delivered as
 * AUTO_REFUND_STATUS_WEBHOOK with the official payload under
 * data.auto_refund (cf_refund_id, cf_payment_id, order_id, refund_amount,
 * refund_currency, refund_status, refund_type). There is no merchant
 * refund_id of ours, so the signature-verified payload is the source of
 * truth and is recorded through recordGatewayAutoRefund. Legacy deliveries
 * that nested the fields under data.refund remain supported.
 *
 * Merchant-requested refunds (REFUND_STATUS_WEBHOOK) carry data.refund with
 * our refund_id / Cashfree's cf_refund_id and are reconciled through the
 * official status API, which re-verifies order identity, refund identity,
 * amount and currency before SUCCESS.
 */
async function processRefundWebhookEvent(type, data, client) {
  if (type === 'AUTO_REFUND_STATUS_WEBHOOK') {
    const result = await recordGatewayAutoRefund({ payload: data, source: 'webhook' });
    return { handled: true, result: result.status };
  }

  const refundData = data?.refund || {};
  const merchantRefundId = String(refundData.refund_id || '');
  const cfRefundId = String(refundData.cf_refund_id || '');
  const orderNo = String(refundData.order_id || data?.order?.order_id || '');

  const conditions = [];
  if (merchantRefundId) conditions.push({ internalRefundId: merchantRefundId });
  if (cfRefundId) conditions.push({ cashfreeRefundId: cfRefundId });
  if (conditions.length) {
    const txn = await RefundTransaction.findOne({ $or: conditions });
    if (txn) {
      // Reconcile through the official status API, which verifies order
      // identity, refund identity, amount and currency before SUCCESS.
      const result = await refreshRefundStatus({ refundId: txn, client });
      return { handled: true, result: result.status };
    }
  }

  // A merchant refund we do not know (should not happen: the refund row is
  // always persisted before submission). Log for visibility, never ack-fail.
  await recordPaymentAudit({
    entity: 'webhook', entityRef: orderNo || merchantRefundId || cfRefundId,
    action: 'refund_webhook_unmatched', source: 'webhook',
    details: `type ${type}, refund ${merchantRefundId || cfRefundId}`,
  }).catch(() => {});
  return { handled: true, result: 'refund_not_found' };
}

async function processWebhookEvent(parsed, gatewayPaymentId, client) {
  const type = String(parsed?.type || '').toUpperCase();
  // Official Cashfree names (PAYMENT_SUCCESS_WEBHOOK, ...) normalize to the
  // internal names; legacy aliases pass through unchanged.
  const normalizedType = PAYMENT_EVENT_ALIASES[type] || type;
  const data = parsed?.data || {};

  if (REFUND_WEBHOOK_TYPES.includes(normalizedType) || (normalizedType.startsWith('REFUND') && (data?.refund || data?.auto_refund || !data?.order))) {
    return processRefundWebhookEvent(normalizedType, data, client);
  }

  const orderNo = String(data?.order?.order_id || '');
  if (!orderNo) return { handled: false };

  if (normalizedType === 'PAYMENT_SUCCESS') {
    const result = await confirmOnlinePayment({ orderNumber: orderNo, source: 'webhook', gatewayPaymentId, client });
    return { handled: true, result: result.status };
  }

  if (normalizedType === 'PAYMENT_FAILED' || normalizedType === 'PAYMENT_USER_DROPPED') {
    // A failed attempt must never downgrade an order that is already paid or
    // confirmed. The gateway's own order status stays authoritative.
    const order = await Order.findOne({ orderNo });
    if (!order) return { handled: true, result: 'order_not_found' };
    if (order.status !== 'payment_pending') return { handled: true, result: 'already_confirmed' };
    const result = await confirmOnlinePayment({ orderId: order._id, source: 'webhook', gatewayPaymentId, client });
    if (['failed', 'expired', 'cancelled'].includes(result.status)) {
      await releasePendingOrder({ order, terminalStatus: result.status, source: 'webhook' });
    }
    await PaymentTransaction.updateOne(
      { internalOrderId: order._id, paymentStatus: { $in: ['payment_pending', 'payment_processing'] } },
      { $set: { gatewayStatus: type } },
    ).catch(() => {});
    return { handled: true, result: result.status };
  }

  return { handled: false };
}

// Marks a webhook event row after an inline processing attempt. Only a
// successful outcome moves the event to 'processed'; failures stay 'failed'
// with a retry schedule (bounded by WEBHOOK_MAX_PROCESSING_ATTEMPTS) so the
// reconciliation worker and duplicate deliveries can recover them.
async function markWebhookOutcome(eventId, { error = '', handled = false, duplicateDelivery = false, attempts = 0 }) {
  const failedForGood = attempts >= WEBHOOK_MAX_PROCESSING_ATTEMPTS;
  const update = handled
    ? { $set: { processingStatus: 'processed', processedAt: new Date(), processingError: '', nextRetryAt: null } }
    : {
        $set: {
          processingStatus: failedForGood ? 'manual_review' : 'failed',
          processedAt: null,
          processingError: String(error).slice(0, 300),
          nextRetryAt: failedForGood ? null : new Date(Date.now() + webhookRetryBackoffMs(attempts)),
        },
        $inc: { processingAttempts: 1 },
      };
  if (duplicateDelivery) update.$set = { ...(update.$set || {}), duplicate: true };
  await WebhookEvent.updateOne({ eventId }, update).catch(() => {});
}

router.post('/cashfree', webhookLimiter, async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : null;
  const secret = config.payments.webhookSecret;
  if (!secret) {
    console.error('Cashfree webhook secret is not configured');
    return res.status(503).json({ error: 'Webhook is not configured' });
  }
  const signature = `${req.headers['x-webhook-signature'] || ''}`;
  const timestamp = `${req.headers['x-webhook-timestamp'] || ''}`;
  if (!verifyCashfreeSignature(rawBody, signature, timestamp, secret)) {
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Invalid webhook payload' });
  }

  const eventId = createHash('sha256').update(rawBody).digest('hex');
  const type = String(parsed?.type || '').toUpperCase();
  const sanitized = sanitizePayload(parsed);
  const gatewayPaymentId = sanitized.payment.payment_id;

  // Durable dedup: an identical delivery of an event that already processed
  // successfully is acknowledged without reprocessing (events are never
  // processed twice). A duplicate delivery of an event whose processing
  // previously FAILED remains eligible for recovery and is reprocessed.
  let reprocessing = false;
  let existingAttempts = 0;
  try {
    await WebhookEvent.create({ eventId, type: sanitized.type, signatureVerified: true, payloadHash: eventId, payload: sanitized, fullPayload: parsed, processingStatus: 'received' });
  } catch (error) {
    if (error?.code === 11000) {
      const existing = await WebhookEvent.findOne({ eventId }).catch(() => null);
      if (webhookEventSucceeded(existing)) {
        await WebhookEvent.updateOne({ eventId }, { $set: { duplicate: true } }).catch(() => {});
        return res.json({ received: true, duplicate: true });
      }
      // Previously failed or never completed — reprocess this delivery.
      reprocessing = true;
      existingAttempts = Number(existing?.processingAttempts || 0);
    } else {
      return res.status(500).json({ error: 'Webhook storage failed' });
    }
  }

  try {
    const outcome = await processWebhookEvent(parsed, gatewayPaymentId, createCashfreeClient());
    if (outcome.handled) {
      await markWebhookOutcome(eventId, { handled: true, duplicateDelivery: reprocessing });
      return res.json({ received: true, ...(reprocessing ? { reprocessed: true } : {}) });
    }
    if (SUPPORTED_WEBHOOK_TYPES.includes(type)) {
      // A supported event we could not process (e.g. missing order id) is
      // never silently acknowledged: the event is marked failed with a retry
      // schedule and Cashfree is told to retry the delivery.
      await markWebhookOutcome(eventId, { error: `unprocessed supported event ${type}`, duplicateDelivery: reprocessing, attempts: existingAttempts + 1 });
      return res.status(500).json({ error: 'Webhook event could not be processed' });
    }
    // Unknown/unsupported event types are acknowledged for visibility.
    await markWebhookOutcome(eventId, { handled: true });
    await WebhookEvent.updateOne({ eventId }, { $set: { processingError: `unhandled type ${sanitized.type}` } }).catch(() => {});
    return res.json({ received: true, unhandled: sanitized.type });
  } catch (error) {
    // Let Cashfree retry delivery when processing fails; the durable failed
    // state also makes the event recoverable by the reconciliation worker.
    await markWebhookOutcome(eventId, { error: error.message, duplicateDelivery: reprocessing, attempts: existingAttempts + 1 });
    console.error('Cashfree webhook processing failed:', error.message);
    return res.status(500).json({ error: 'Webhook processing failed' });
  }
});

/**
 * Re-processes a stored webhook event (used by the reconciliation worker's
 * failed-event recovery). The signature was verified at delivery time; only
 * the processing logic re-runs.
 */
export async function processStoredWebhookEvent(event, client = createCashfreeClient()) {
  const parsed = event?.fullPayload || event?.full_payload || null;
  if (!parsed || typeof parsed !== 'object') {
    const error = new Error('stored webhook payload is not available for reprocessing');
    error.unrecoverable = true;
    throw error;
  }
  const sanitized = sanitizePayload(parsed);
  return processWebhookEvent(parsed, sanitized.payment.payment_id, client);
}

export const cashfreeWebhookRouter = router;
