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

// Official Cashfree refund webhook events.
const REFUND_WEBHOOK_TYPES = Object.freeze(['REFUND_STATUS_WEBHOOK', 'AUTO_REFUND_STATUS_WEBHOOK']);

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
  const order = parsed?.data?.order || {};
  const payment = parsed?.data?.payment || {};
  const refund = parsed?.data?.refund || {};
  return {
    type: String(parsed?.type || 'UNKNOWN').slice(0, 60),
    order: { order_id: String(order.order_id || ''), order_status: String(order.order_status || ''), order_amount: String(order.order_amount || '') },
    payment: { payment_id: String(payment.payment_id || payment.cf_payment_id || ''), payment_status: String(payment.payment_status || payment.status || '') },
    refund: {
      refund_id: String(refund.refund_id || ''),
      cf_refund_id: String(refund.cf_refund_id || ''),
      refund_status: String(refund.refund_status || refund.status || ''),
      order_id: String(refund.order_id || ''),
      refund_amount: String(refund.refund_amount || ''),
      refund_currency: String(refund.refund_currency || ''),
    },
  };
}

/**
 * Refund events carry the order under data.refund.order_id (there is no
 * data.order for refund webhooks), so they must be routed before the
 * payment-event order lookup.
 */
async function processRefundWebhookEvent(type, data, client) {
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

  // Automatic refunds have no merchant refund_id of ours — record them from
  // the signature-verified official payload.
  if (type === 'AUTO_REFUND_STATUS_WEBHOOK') {
    const result = await recordGatewayAutoRefund({ payload: data, source: 'webhook' });
    return { handled: true, result: result.status };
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
  const data = parsed?.data || {};

  if (REFUND_WEBHOOK_TYPES.includes(type) || (type.startsWith('REFUND') && (data?.refund || !data?.order))) {
    return processRefundWebhookEvent(type, data, client);
  }

  const orderNo = String(data?.order?.order_id || '');
  if (!orderNo) return { handled: false };

  if (type === 'PAYMENT_SUCCESS') {
    const result = await confirmOnlinePayment({ orderNumber: orderNo, source: 'webhook', gatewayPaymentId, client });
    return { handled: true, result: result.status };
  }

  if (type === 'PAYMENT_FAILED' || type === 'PAYMENT_USER_DROPPED') {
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
  const sanitized = sanitizePayload(parsed);
  const gatewayPaymentId = sanitized.payment.payment_id;

  // Durable dedup: identical deliveries (replays) are acknowledged without
  // reprocessing. Distinct events still get their own record.
  try {
    await WebhookEvent.create({ eventId, type: sanitized.type, signatureVerified: true, payloadHash: eventId, payload: sanitized });
  } catch (error) {
    if (error?.code === 11000) {
      await WebhookEvent.updateOne({ eventId }, { $set: { duplicate: true } }).catch(() => {});
      return res.json({ received: true, duplicate: true });
    }
    return res.status(500).json({ error: 'Webhook storage failed' });
  }

  try {
    const outcome = await processWebhookEvent(parsed, gatewayPaymentId, createCashfreeClient());
    await WebhookEvent.updateOne({ eventId }, { $set: { processedAt: new Date(), processingError: outcome.handled ? '' : `unhandled type ${sanitized.type}` } });
    res.json({ received: true });
  } catch (error) {
    // Let Cashfree retry delivery when processing fails.
    await WebhookEvent.updateOne({ eventId }, { $set: { processedAt: new Date(), processingError: String(error.message).slice(0, 300) } }).catch(() => {});
    console.error('Cashfree webhook processing failed:', error.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

export const cashfreeWebhookRouter = router;
