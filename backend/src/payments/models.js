import mongoose from 'mongoose';

// Payment state is tracked separately from order fulfilment status.
// Order.status 'payment_pending' remains the historical "awaiting payment"
// marker for backward compatibility; PaymentTransaction holds the rich state.
export const PAYMENT_STATUSES = Object.freeze([
  'payment_pending', 'payment_processing', 'payment_success', 'payment_failed',
  'payment_expired', 'payment_cancelled', 'refund_pending', 'partially_refunded',
  'refunded', 'manual_review',
]);

export const RECONCILIATION_STATUSES = Object.freeze(['none', 'scheduled', 'in_progress', 'manual_review', 'reconciled']);

export const PaymentTransaction = mongoose.model('PaymentTransaction', new mongoose.Schema({
  internalOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  orderNumber: { type: String, required: true, index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  cashfreeOrderId: { type: String, index: true },
  cashfreePaymentId: { type: String, default: '', index: true },
  paymentSessionId: { type: String, default: '' },
  amountPaise: { type: Number, required: true, min: 1 },
  currency: { type: String, default: 'INR' },
  paymentMethod: { type: String, default: 'upi' },
  paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'payment_pending', index: true },
  gatewayStatus: { type: String, default: '' },
  idempotencyKey: { type: String, required: true, unique: true },
  source: { type: String, default: '' },
  verifiedAt: { type: Date, default: null },
  paymentCompletedAt: { type: Date, default: null },
  failureReason: { type: String, default: '' },
  reconciliationStatus: { type: String, enum: RECONCILIATION_STATUSES, default: 'scheduled' },
  reconciliationAttempts: { type: Number, default: 0 },
  lastCheckedAt: { type: Date, default: null },
  nextCheckAt: { type: Date, default: () => new Date(), index: true },
}, { timestamps: true }));
PaymentTransaction.schema.index({ paymentStatus: 1, nextCheckAt: 1 });
PaymentTransaction.schema.index({ internalOrderId: 1, paymentStatus: 1 });

export const REFUND_STATUSES = Object.freeze(['requested', 'refund_pending', 'success', 'failed', 'manual_review']);

export const RefundTransaction = mongoose.model('RefundTransaction', new mongoose.Schema({
  internalRefundId: { type: String, required: true, unique: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  orderNumber: { type: String, required: true, index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  paymentTransaction: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentTransaction', index: true },
  cashfreeRefundId: { type: String, default: '', index: true },
  // Gateway payment reference (cf_payment_id) from automatic refund payloads.
  cashfreePaymentId: { type: String, default: '' },
  refundType: { type: String, default: '' },
  amountPaise: { type: Number, required: true, min: 1 },
  reason: { type: String, default: '' },
  status: { type: String, enum: REFUND_STATUSES, default: 'requested', index: true },
  // Durable finalization flags: a refund marked SUCCESS is only fully
  // reconciled once the ledger entry and order update have also persisted.
  // Crashes between those steps are recovered by the reconciliation worker.
  ledgerRecordedAt: { type: Date, default: null },
  orderFinalizedAt: { type: Date, default: null },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  requestedAt: { type: Date, default: () => new Date() },
  completedAt: { type: Date, default: null },
  failureReason: { type: String, default: '' },
  reconciliationAttempts: { type: Number, default: 0 },
  lastCheckedAt: { type: Date, default: null },
  nextCheckAt: { type: Date, default: () => new Date(), index: true },
}, { timestamps: true }));
RefundTransaction.schema.index({ status: 1, nextCheckAt: 1 });

// Verified webhook deliveries, deduplicated by the payload hash so replays
// and duplicate deliveries are visible but processed once.
// Processing state is durable: an event that fails processing stays 'failed'
// (eligible for retry by the reconciliation worker and by duplicate
// deliveries) and only moves to 'processed' after the logic succeeded.
export const WEBHOOK_PROCESSING_STATUSES = Object.freeze(['received', 'processed', 'failed', 'manual_review']);

export const WebhookEvent = mongoose.model('WebhookEvent', new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  type: { type: String, default: 'UNKNOWN' },
  signatureVerified: { type: Boolean, default: false },
  payloadHash: { type: String, index: true },
  // Sanitized metadata for dashboards/inspection.
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
  // Full parsed payload retained for durable retry of failed events.
  // Signatures were verified at delivery time; retries only re-run logic.
  fullPayload: { type: mongoose.Schema.Types.Mixed, default: null },
  duplicate: { type: Boolean, default: false },
  processingStatus: { type: String, enum: WEBHOOK_PROCESSING_STATUSES, default: 'received', index: true },
  processingAttempts: { type: Number, default: 0 },
  nextRetryAt: { type: Date, default: null, index: true },
  processedAt: { type: Date, default: null },
  processingError: { type: String, default: '' },
  receivedAt: { type: Date, default: () => new Date() },
}, { timestamps: true }));
WebhookEvent.schema.index({ processingStatus: 1, nextRetryAt: 1 });

export const PaymentAudit = mongoose.model('PaymentAudit', new mongoose.Schema({
  entity: { type: String, enum: ['payment', 'refund', 'webhook'], required: true },
  entityRef: { type: String, required: true, index: true },
  action: { type: String, required: true },
  from: { type: String, default: '' },
  to: { type: String, default: '' },
  amountPaise: { type: Number, default: 0 },
  source: { type: String, default: '' },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  details: { type: String, default: '' },
  at: { type: Date, default: () => new Date() },
}));

// Lease document used by the reconciliation worker so multiple backend
// replicas never process the same batch concurrently.
export const ReconciliationLock = mongoose.model('ReconciliationLock', new mongoose.Schema({
  _id: { type: String, default: 'payments' },
  leaseOwner: { type: String, default: '' },
  leaseExpiresAt: { type: Date, default: null },
  lastRunAt: { type: Date, default: null },
  lastRunSummary: { type: String, default: '' },
}));

export async function recordPaymentAudit(entry) {
  try {
    await PaymentAudit.create({
      entity: entry.entity,
      entityRef: entry.entityRef,
      action: entry.action,
      from: entry.from,
      to: entry.to,
      amountPaise: entry.amountPaise || 0,
      source: entry.source || '',
      actorId: entry.actorId || null,
      details: (entry.details || '').slice(0, 500),
    });
  } catch (error) {
    // Audit failures must never block a financial operation.
    console.error('Payment audit write failed:', error.message);
  }
}
