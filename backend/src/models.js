import mongoose from 'mongoose';

const scratchOfferSchema = new mongoose.Schema({ enabled: { type: Boolean, default: false }, minQuantity: { type: Number, min: 0, default: 0 }, minSpendPaise: { type: Number, min: 0, default: 0 }, rewardPaise: { type: Number, min: 0, default: 0 } }, { _id: false });
const packagingSchema = new mongoose.Schema({ name: { type: String, required: true }, units: { type: Number, min: 1, required: true }, pricePaise: { type: Number, min: 0, required: true }, mrpPaise: { type: Number, min: 0 }, costPaise: { type: Number, min: 0 }, enabled: { type: Boolean, default: true }, onlineScratchOffer: { type: scratchOfferSchema, default: () => ({}) }, codScratchOffer: { type: scratchOfferSchema, default: () => ({}) } }, { _id: false });
const deliveryStatsSchema = new mongoose.Schema({ ordersDelivered: { type: Number, min: 0, default: 0 } }, { _id: false });
const returnEventSchema = new mongoose.Schema({ partner: {type:mongoose.Schema.Types.ObjectId,ref:'User'}, status: { type: String, required: true }, note: { type: String, default: '' }, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, at: { type: Date, default: Date.now } }, { _id: false });
const deletionRequestSchema = new mongoose.Schema({ status: { type: String, enum: ['pending', 'processing', 'completed', 'rejected'], default: 'pending' }, requestedAt: { type: Date, required: true } }, { _id: false });

export const User = mongoose.model('User', new mongoose.Schema({
  name: { type: String, required: true }, phone: { type: String, unique: true }, email: { type: String, default: '' }, address: { type: String, default: '' }, avatarUrl: { type: String, default: '' },
  city: {type:String,trim:true,maxlength:100,default:''}, area: { type: String, default: '' }, state: { type: String, default: '' }, district: { type: String, default: '' }, block: { type: String, default: '' }, latitude: { type: Number, min: -90, max: 90 }, longitude: { type: Number, min: -180, max: 180 }, locationUpdatedAt: { type: Date },
  passwordHash: String, fcmTokens: { type: [String], default: [] }, sessionVersion: { type: Number, default: 0 }, role: { type: String, enum: ['admin', 'retailer', 'customer', 'delivery', 'supplier'], default: 'retailer' },
  categories: { type: [String], default: [] }, factoryName: { type: String, trim: true, maxlength: 140, default: '' },
  accountStatus: { type: String, enum: ['active', 'suspended', 'deleted'], default: 'active' },
  approvalStatus: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' }, deliveryStats: { type: deliveryStatsSchema, default: () => ({}) }, deletionRequest: { type: deletionRequestSchema, default: null },
}, { timestamps: true }));

export const Category = mongoose.model('Category', new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  description: { type: String, trim: true, maxlength: 240, default: '' },
  sortOrder: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
}, { timestamps: true }));
Category.schema.index({ active: 1, sortOrder: 1, name: 1 });

const dealSchema = new mongoose.Schema({minPaise:Number,offPaise:Number},{_id:false});
export const Product = mongoose.model('Product', new mongoose.Schema({ name: { type: String, required: true }, category: String, description: { type: String, default: '' }, imageUrl: String, imageUrls: { type: [String], default: [] }, deals: {customer:dealSchema,retailer:dealSchema}, audience: { type: String, enum: ['retailer', 'customer', 'both'], default: 'retailer', index: true }, nonRefundable: { type: Boolean, default: false }, scratchOffer: { type: scratchOfferSchema, default: () => ({}) }, mrpPaise: Number, wholesalePricePaise: { type: Number, min: 0, default: 0 }, stockUnits: { type: Number, default: 0 }, inStock: { type: Boolean, default: true }, packaging: [packagingSchema], active: { type: Boolean, default: true } }, { timestamps: true }));
const orderEventSchema = new mongoose.Schema({ partner: {type:mongoose.Schema.Types.ObjectId,ref:'User'}, status: { type: String, required: true }, note: { type: String, default: '' }, changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, at: { type: Date, default: Date.now } }, { _id: false });
export const Order = mongoose.model('Order', new mongoose.Schema({ orderNo: { type: String, unique: true }, retailer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, packingAssignedAt: { type: Date, default: null }, supplierPackedAt: { type: Date, default: null }, packingNote: { type: String, default: '' }, deliveryAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },   items: [{ product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, name: String, imageUrl: String, imageUrls: { type: [String], default: [] }, packaging: String, quantity: Number, unitPricePaise: Number, unitMrpPaise: { type: Number, default: null }, unitCostPaise: { type: Number, default: null }, conversionUnits: Number, nonRefundable: { type: Boolean, default: false }, scratchOffer: { enabled: Boolean, minQuantity: Number, minSpendPaise: Number, rewardPaise: Number } }], totalPaise: Number, productDiscountPaise: Number, discountPaise: { type: Number, default: 0 }, couponCode: { type: String, default: '' }, status: { type: String, default: 'pending', enum: ['payment_pending', 'pending', 'confirmed', 'packing_assigned', 'packed', 'assigned', 'dispatched', 'delivered', 'cancelled'] }, statusHistory: { type: [orderEventSchema], default: [] }, paymentMethod: String, deliveredAt: Date, cashCollection: { confirmed: { type: Boolean, default: null }, confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, confirmedAt: { type: Date, default: null }, amountPaise: { type: Number, min: 0, default: 0 }, flaggedAt: { type: Date, default: null }, reason: { type: String, default: '' } }, returnRequest: { status: { type: String, enum: ['none', 'requested', 'accepted', 'rejected', 'picked_up', 'received', 'refund_pending', 'refunded', 'paid'], default: 'none' }, requestedAt: Date, reason: String, refundMethod: { type: String, enum: ['cash', 'online', 'upi', 'manual_review'] }, upiId: { type: String, default: '' }, refundAmountPaise: { type: Number, min: 0, default: 0 }, ledgerRecordedAt: { type: Date, default: null }, pickupAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, pickupAt: Date, receivedAt: Date, refundInitiatedAt: Date, refundedAt: Date, refundReference: String, processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, adminNote: String, events: { type: [returnEventSchema], default: [] } } }, { timestamps: true }));

// Cursor pagination uses compound tie-breaker sorts to avoid duplicates when timestamps match.
User.schema.index({ role: 1, createdAt: -1, _id: -1 });
User.schema.index({ role: 1, approvalStatus: 1, createdAt: -1, _id: -1 });
Product.schema.index({ active: 1, name: 1, _id: 1 });
Order.schema.index({ createdAt: -1, _id: -1 });
Order.schema.index({ retailer: 1, createdAt: -1, _id: -1 });
Order.schema.index({ supplier: 1, createdAt: -1, _id: -1 });
Order.schema.index({ deliveryAgent: 1, createdAt: -1, _id: -1 });
Order.schema.index({ status: 1, createdAt: -1, _id: -1 });
Order.schema.index({ 'returnRequest.pickupAgent': 1, 'returnRequest.status': 1, createdAt: -1, _id: -1 });
Order.schema.index({ 'returnRequest.status': 1, 'returnRequest.requestedAt': -1, _id: -1 });
Order.schema.index({ 'returnRequest.refundReference': 1 }, { sparse: true });

// Durable financial ledger. Money is always integer paise; each event carries a
// unique idempotencyKey so the same financial event can never be recorded twice.
const FINANCIAL_EVENT_TYPES = Object.freeze([
  'online_payment_received', 'cod_payment_collected', 'online_refund_initiated',
  'online_refund_completed', 'cash_refund_completed', 'payment_adjustment',
  'refund_adjustment', 'settlement_received', 'gateway_fee_recorded',
]);
export const FinancialTransaction = mongoose.model('FinancialTransaction', new mongoose.Schema({
  transactionId: { type: String, required: true, unique: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', index: true },
  orderNumber: { type: String, default: '', index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  transactionType: { type: String, enum: FINANCIAL_EVENT_TYPES, required: true, index: true },
  paymentMethod: { type: String, default: '' },
  refundMethod: { type: String, default: '' },
  amountPaise: { type: Number, required: true, min: 0 },
  currency: { type: String, default: 'INR' },
  transactionStatus: { type: String, default: 'completed' },
  gatewayReference: { type: String, default: '' },
  refundReference: { type: String, default: '', index: true },
  processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  occurredAt: { type: Date, default: () => new Date(), index: true },
  idempotencyKey: { type: String, required: true, unique: true },
  auditReference: { type: String, default: '' },
}, { timestamps: true }));
FinancialTransaction.schema.index({ transactionType: 1, occurredAt: -1 });

// Persistent in-app notifications for website and Android. FCM push is
// best-effort; these records are the durable source of truth. dedupeKey
// (sparse unique) prevents duplicate notifications for the same event.
export const Notification = mongoose.model('Notification', new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  audience: { type: String, enum: ['customer', 'admin', 'delivery', 'supplier'], default: 'customer' },
  title: { type: String, required: true },
  body: { type: String, required: true },
  type: { type: String, default: 'general', index: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  orderNo: { type: String, default: '' },
  refundReference: { type: String, default: '' },
  amountPaise: { type: Number, min: 0, default: 0 },
  dedupeKey: { type: String },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: () => new Date(), index: true },
}));
Notification.schema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
Notification.schema.index({ recipient: 1, readAt: 1, createdAt: -1 });

export const OtpChallenge = mongoose.model('OtpChallenge', new mongoose.Schema({
  requestId: { type: String, unique: true, index: true },
  destination: { type: String, required: true, index: true },
  purpose: { type: String, enum: ['registration', 'password-reset'], default: 'registration', index: true },
  providerSessionId: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date, default: null },
  registrationTokenHash: { type: String, default: null },
  registrationTokenExpiresAt: { type: Date, default: null },
  resetTokenHash: { type: String, default: null },
  resetTokenExpiresAt: { type: Date, default: null },
  resetTokenUsedAt: { type: Date, default: null },
}, { timestamps: true }));
OtpChallenge.schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AppSetting = mongoose.model('AppSetting', new mongoose.Schema({ key: { type: String, unique: true, required: true }, locations: { type: [mongoose.Schema.Types.Mixed], default: [] }, enabled: { type: Boolean, default: false }, minOrderPaise: { type: Number, min: 0, default: 0 }, discountPaise: { type: Number, min: 0, default: 0 }, supportPhone: { type: String, default: '' }, supportEmail: { type: String, default: '' }, seo: { type: mongoose.Schema.Types.Mixed, default: null } }, { timestamps: true }));

export const Coupon = mongoose.model('Coupon', new mongoose.Schema({ code: { type: String, required: true, unique: true, uppercase: true, trim: true }, name: { type: String, required: true }, discountPaise: { type: Number, min: 0, required: true }, minOrderPaise: { type: Number, min: 0, default: 0 }, startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true }, active: { type: Boolean, default: true } }, { timestamps: true }));

export const ScratchCoupon = mongoose.model('ScratchCoupon', new mongoose.Schema({ code: { type: String, unique: true, uppercase: true, trim: true }, retailer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, sourceOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', unique: true }, discountPaise: { type: Number, min: 1, required: true }, minOrderPaise: { type: Number, min: 0, default: 0 }, usedAt: { type: Date, default: null }, reservedOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null } }, { timestamps: true }));
ScratchCoupon.schema.index({ retailer: 1, usedAt: 1, createdAt: -1 });

Order.schema.index({'statusHistory.partner':1});
Order.schema.index({'returnRequest.events.partner':1});
