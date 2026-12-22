import mongoose from 'mongoose';

const scratchOfferSchema = new mongoose.Schema({ enabled: { type: Boolean, default: false }, minQuantity: { type: Number, min: 0, default: 0 }, minSpendPaise: { type: Number, min: 0, default: 0 }, rewardPaise: { type: Number, min: 0, default: 0 } }, { _id: false });
const packagingSchema = new mongoose.Schema({ name: { type: String, required: true }, units: { type: Number, min: 1, required: true }, pricePaise: { type: Number, min: 0, required: true }, enabled: { type: Boolean, default: true }, onlineScratchOffer: { type: scratchOfferSchema, default: () => ({}) }, codScratchOffer: { type: scratchOfferSchema, default: () => ({}) } }, { _id: false });
const deliveryStatsSchema = new mongoose.Schema({ ordersDelivered: { type: Number, min: 0, default: 0 } }, { _id: false });
const deletionRequestSchema = new mongoose.Schema({ status: { type: String, enum: ['pending', 'processing', 'completed', 'rejected'], default: 'pending' }, requestedAt: { type: Date, required: true } }, { _id: false });

export const User = mongoose.model('User', new mongoose.Schema({
  name: { type: String, required: true }, phone: { type: String, unique: true }, email: { type: String, default: '' }, address: { type: String, default: '' }, avatarUrl: { type: String, default: '' },
  area: { type: String, default: '' }, state: { type: String, default: '' }, district: { type: String, default: '' }, block: { type: String, default: '' }, latitude: { type: Number, min: -90, max: 90 }, longitude: { type: Number, min: -180, max: 180 }, locationUpdatedAt: { type: Date },
  passwordHash: String, fcmTokens: { type: [String], default: [] }, sessionVersion: { type: Number, default: 0 }, role: { type: String, enum: ['admin', 'retailer', 'customer', 'delivery'], default: 'retailer' },
  accountStatus: { type: String, enum: ['active', 'suspended', 'deleted'], default: 'active' },
  approvalStatus: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' }, deliveryStats: { type: deliveryStatsSchema, default: () => ({}) }, deletionRequest: { type: deletionRequestSchema, default: null },
}, { timestamps: true }));

export const Product = mongoose.model('Product', new mongoose.Schema({ name: { type: String, required: true }, category: String, description: { type: String, default: '' }, imageUrl: String, imageUrls: { type: [String], default: [] }, audience: { type: String, enum: ['retailer', 'customer', 'both'], default: 'retailer', index: true }, nonRefundable: { type: Boolean, default: false }, scratchOffer: { type: scratchOfferSchema, default: () => ({}) }, mrpPaise: Number, wholesalePricePaise: { type: Number, min: 0, default: 0 }, stockUnits: { type: Number, default: 0 }, inStock: { type: Boolean, default: true }, packaging: [packagingSchema], active: { type: Boolean, default: true } }, { timestamps: true }));
const orderEventSchema = new mongoose.Schema({ status: { type: String, required: true }, note: { type: String, default: '' }, changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, at: { type: Date, default: Date.now } }, { _id: false });
export const Order = mongoose.model('Order', new mongoose.Schema({ orderNo: { type: String, unique: true }, retailer: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, deliveryAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },   items: [{ product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, name: String, imageUrl: String, imageUrls: { type: [String], default: [] }, packaging: String, quantity: Number, unitPricePaise: Number, conversionUnits: Number, nonRefundable: { type: Boolean, default: false }, scratchOffer: { enabled: Boolean, minQuantity: Number, minSpendPaise: Number, rewardPaise: Number } }], totalPaise: Number, discountPaise: { type: Number, default: 0 }, couponCode: { type: String, default: '' }, status: { type: String, default: 'pending', enum: ['payment_pending', 'pending', 'confirmed', 'packed', 'assigned', 'dispatched', 'delivered', 'cancelled'] }, statusHistory: { type: [orderEventSchema], default: [] }, paymentMethod: String, deliveredAt: Date, returnRequest: { status: { type: String, enum: ['none', 'requested', 'accepted', 'rejected', 'picked_up', 'received', 'refund_pending', 'refunded', 'paid'], default: 'none' }, requestedAt: Date, reason: String, refundMethod: { type: String, enum: ['cash', 'upi'] }, upiId: String, pickupAgent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, pickupAt: Date, receivedAt: Date, refundedAt: Date, refundReference: String, adminNote: String } }, { timestamps: true }));

// Cursor pagination uses compound tie-breaker sorts to avoid duplicates when timestamps match.
User.schema.index({ role: 1, createdAt: -1, _id: -1 });
User.schema.index({ role: 1, approvalStatus: 1, createdAt: -1, _id: -1 });
Product.schema.index({ active: 1, name: 1, _id: 1 });
Order.schema.index({ createdAt: -1, _id: -1 });
Order.schema.index({ retailer: 1, createdAt: -1, _id: -1 });
Order.schema.index({ deliveryAgent: 1, createdAt: -1, _id: -1 });
Order.schema.index({ status: 1, createdAt: -1, _id: -1 });
Order.schema.index({ 'returnRequest.pickupAgent': 1, 'returnRequest.status': 1, createdAt: -1, _id: -1 });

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

export const AppSetting = mongoose.model('AppSetting', new mongoose.Schema({ key: { type: String, unique: true, required: true }, locations: { type: [mongoose.Schema.Types.Mixed], default: [] }, enabled: { type: Boolean, default: false }, minOrderPaise: { type: Number, min: 0, default: 0 }, discountPaise: { type: Number, min: 0, default: 0 }, supportPhone: { type: String, default: '' }, supportEmail: { type: String, default: '' } }, { timestamps: true }));

export const Coupon = mongoose.model('Coupon', new mongoose.Schema({ code: { type: String, required: true, unique: true, uppercase: true, trim: true }, name: { type: String, required: true }, discountPaise: { type: Number, min: 0, required: true }, minOrderPaise: { type: Number, min: 0, default: 0 }, startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true }, active: { type: Boolean, default: true } }, { timestamps: true }));

export const ScratchCoupon = mongoose.model('ScratchCoupon', new mongoose.Schema({ code: { type: String, unique: true, uppercase: true, trim: true }, retailer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, sourceOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', unique: true }, discountPaise: { type: Number, min: 1, required: true }, minOrderPaise: { type: Number, min: 0, default: 0 }, usedAt: { type: Date, default: null }, reservedOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null } }, { timestamps: true }));
ScratchCoupon.schema.index({ retailer: 1, usedAt: 1, createdAt: -1 });
