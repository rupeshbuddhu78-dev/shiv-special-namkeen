import {productDeals, productSavings} from './product-deals.js';
import { buildSupplierReport, mergePackRates, packCostPaise, packMrpPaise, stripCosts, supplierOrderView } from './costing.js';
import {adminWeb} from './admin-web.js';
import { partnerReport } from './partner-report.js';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { createHash, randomBytes } from 'node:crypto';
import DEFAULT_LOCATIONS from '../data/default-locations.json' with { type: 'json' };
import { z } from 'zod';
import { User, Category, Product, Order, OtpChallenge, Coupon, AppSetting, ScratchCoupon, Notification, FinancialTransaction } from './models.js';
import { auth, allow, hash, compare, token } from './auth.js';
import { config } from './config.js';
import { cashfreeCredentialsPresent } from './cashfree-config.js';
import { pushConfigured, sendTestPush, notifyCashCollected, notifyAdminsOfNewOrder, notifyAdminsOfOrderUpdate, notifyAdminsOfReturnUpdate, notifyDeliveryAgent, notifyPickupAgentOfReturn, notifySupplierOfPackingOrder, notifyAdminsOfSupplierPacked, notifyRetailerOfOrderUpdate, notifyCustomerOfReturnUpdate, notifyAdminsOfRefundEvent, registerDevice, unregisterDevice } from './notifications.js';
import { getSeoSettings, saveSeoSettings, renderSeoPage, buildRobotsTxt, buildSitemapXml } from './seo.js';
import { createOrderNumber } from './order-number.js';
import { scratchOfferForPayment } from './scratch-offers.js';
import { createOtpSendHandler } from './otp-send-handler.js';
import { createTwoFactorSmsSender } from './twofactor-sms.js';
import { parsePagination, pageFromRows, withCursorFilter } from './pagination.js';
import { createScratchCouponForOrder } from './scratch-coupon-creation.js';
import { PaymentTransaction, RefundTransaction, WebhookEvent, recordPaymentAudit } from './payments/models.js';
import { ensurePaymentSession, confirmOnlinePayment, verifyAndReleasePending, releasePendingOrder, rupeesString } from './payments/verification-service.js';
import { requestGatewayRefund, refreshRefundStatus } from './payments/refunds.js';
import { cashfreeWebhookRouter } from './payments/webhook.js';
import { reconciliationState } from './payments/reconciliation.js';
import { CashfreeError } from './payments/cashfree-client.js';
import { detectRefundMethod, eligibleRefundPaise, initiateOnlineRefundForReturn, confirmCashRefund, refundCancelledOrder, isOnlineRefund } from './payments/return-service.js';
import { financeSummary, recordFinancialEvent, presetRange, customRange, istDayStart, istMonthStart } from './finance.js';
import { toCsv, toExcelXml, toPdfSummary, inrPaise } from './report-export.js';

export const app = express();
export const SAMASTIPUR_SERVICE_AREAS = Object.freeze([
  'Samastipur', 'Kalyanpur', 'Warisnagar', 'Khanpur', 'Pusa', 'Tajpur', 'Morwa', 'Patori', 'Mohiuddinagar', 'Vidyapatinagar',
  'Dalsinghsarai', 'Ujiarpur', 'Bibhutipur', 'Rosera', 'Singhia', 'Shivajinagar', 'Hasanpur', 'Bithan', 'Sarairanjan', 'Musri Gharari',
]);
export const SERVICE_AREAS = SAMASTIPUR_SERVICE_AREAS;
const serviceAreaSchema = z.string().trim().min(1).max(100);
app.set('trust proxy', 1);
app.use(helmet({
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      // The production API origin must be allowed here or browser fetches from
      // the canonical storefront are blocked by the browser.
      connectSrc: ["'self'", 'https://*.cashfree.com', 'https://api.shivspecial.in'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      formAction: ["'self'", 'https://*.cashfree.com'],
      frameAncestors: ["'self'"],
      frameSrc: ["'self'", 'https://*.cashfree.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", 'https://sdk.cashfree.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    },
  },
}));
const canonicalWebsiteHost = 'shivspecial.in';
const retiredWebsiteHosts = new Set(['shivspecialnamkeen.tech', 'www.shivspecialnamkeen.tech']);
const websiteRedirectHosts = new Set(['www.shivspecial.in']);
app.use((req, res, next) => {
  const host = String(req.hostname || '').toLowerCase();
  const isNavigation = req.method === 'GET' || req.method === 'HEAD';
  const isApiOrCompatibilityPath = req.path === '/api' || req.path.startsWith('/api/');
  if (retiredWebsiteHosts.has(host) && isNavigation && !isApiOrCompatibilityPath) {
    return res.status(410).type('text').send('Gone');
  }
  const shouldRedirectLegacyHost = websiteRedirectHosts.has(host);
  const shouldUpgradeCanonicalHost = host === canonicalWebsiteHost && req.protocol !== 'https';
  if (!isNavigation || isApiOrCompatibilityPath || (!shouldRedirectLegacyHost && !shouldUpgradeCanonicalHost)) return next();
  const originalUrl = String(req.originalUrl || '/');
  const safePathAndQuery = originalUrl.startsWith('/') ? originalUrl : '/';
  return res.redirect(301, `https://${canonicalWebsiteHost}${safePathAndQuery}`);
});
app.use(cors({
  origin: (requestOrigin, callback) => {
    if (!requestOrigin) return callback(null, true);
    return callback(null, config.corsOrigins.includes(requestOrigin) ? requestOrigin : false);
  },
}));
// Cashfree webhooks must receive the original raw body for HMAC signature
// verification, so the webhook router is mounted BEFORE the global JSON parser.
app.use('/api/webhooks', cashfreeWebhookRouter);
app.use(express.json({ limit: '8mb' }));
app.use(rateLimit({ windowMs: 60_000, limit: 120 }));

// Strip MongoDB operator keys ($..., keys containing .) from user input to
// prevent NoSQL operator injection across JSON bodies and query strings.
const escapeRegex = (value) => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isObjectId = (value) => /^[a-f\d]{24}$/i.test(String(value || ''));
const slugifyCategory = (value) => String(value || '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

function stripUnsafeKeys(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) value[i] = stripUnsafeKeys(value[i]);
    return value;
  }
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      delete value[key];
    } else {
      value[key] = stripUnsafeKeys(value[key]);
    }
  }
  return value;
}
app.use((req, _, next) => {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) stripUnsafeKeys(req.body);
  if (req.query && typeof req.query === 'object') stripUnsafeKeys(req.query);
  next();
});

// Supplier rates are visible to admins only. Roles are known once auth() has
// run, so this is checked at the moment a response is written.
app.use((req, res, next) => {
  const sendJson = res.json.bind(res);
  res.json = (body) => sendJson(req.user?.role === 'admin' ? body : stripCosts(body));
  next();
});

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');

const serveSeoHtml = (filename, pageKey) => async (_, res) => {
  try {
    const html = await renderSeoPage(webRoot, filename, pageKey);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch {
    res.sendFile(path.join(webRoot, filename));
  }
};
app.get('/robots.txt', async (_, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(await buildRobotsTxt());
});
app.get('/sitemap.xml', async (_, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(await buildSitemapXml());
});
app.get('/', serveSeoHtml('index.html', 'home'));
app.get('/index.html', serveSeoHtml('index.html', 'home'));
app.get('/privacy.html', serveSeoHtml('privacy.html', 'privacy'));
app.get('/delete-account', serveSeoHtml('account-deletion.html', 'account-deletion'));
app.get('/account-deletion.html', serveSeoHtml('account-deletion.html', 'account-deletion'));
app.get('/account.html', serveSeoHtml('account.html', 'account'));
app.get('/orders.html', serveSeoHtml('orders.html', 'orders'));
app.get('/coupons.html', serveSeoHtml('coupons.html', 'coupons'));
app.get('/supplier', (_, res) => res.redirect('/supplier.html'));

app.use(express.static(webRoot, { index: false }));

const cloudinaryConfigured = () => Boolean(
  config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret,
);
if (cloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: config.cloudinary.cloudName,
    api_key: config.cloudinary.apiKey,
    api_secret: config.cloudinary.apiSecret,
  });
}
const cloudinaryUrl = z.string().url().refine(
  (value) => value.startsWith('https://res.cloudinary.com/'),
  'image must be a Cloudinary URL',
);

adminWeb(app);
app.get('/admin', (_,res)=>res.redirect('/admin.html'));
app.get('/api/seo/public', async (_, res) => res.json(await getSeoSettings()));
app.get('/api/admin/seo', auth, allow('admin'), async (_, res) => res.json(await getSeoSettings()));
app.put('/api/admin/seo', auth, allow('admin'), async (req, res) => {
  try {
    res.json(await saveSeoSettings(req.body || {}));
  } catch (error) {
    res.status(400).json({ error: error.message || 'Invalid SEO settings' });
  }
});
const cashfreeConfigured = () => cashfreeCredentialsPresent(config.cashfree.environment, config.cashfree.appId, config.cashfree.secretKey);
app.get('/health', (_, res) => res.json({ ok: true, name: 'Shiv Special API', version: '1.3.0', imageStorage: cloudinaryConfigured() ? 'cloudinary' : 'not-configured', cashfree: cashfreeConfigured() ? `${config.cashfree.environment}-configured` : 'not-configured', payments: { webhook: config.payments.webhookSecret ? 'webhook-configured' : 'webhook-not-configured', worker: reconciliationState() }, otp: twoFactorConfigured() ? '2factor-configured' : 'not-configured', push: pushConfigured() ? 'configured' : 'not-configured' }));
app.get('/api/payments/config', auth, allow('retailer', 'customer'), (_, res) => res.json({ enabled: cashfreeConfigured(), environment: config.cashfree.environment }));

const profile = (user) => ({
  id: user._id.toString(),
  name: user.name || '',
  phone: user.phone || '',
  address: user.address || '',
  avatarUrl: user.avatarUrl || '',
  role: user.role,
  categories: Array.isArray(user.categories) ? user.categories : [],
  factoryName: user.factoryName || '',
  area: user.area || '',
  city: user.city || '', state: user.state || '', district: user.district || '', block: user.block || '',
  latitude: user.latitude ?? null,
  longitude: user.longitude ?? null,
  locationUpdatedAt: user.locationUpdatedAt || null,
  // Older delivery records predate approvalStatus/accountStatus. Treat only missing
  // values as the legacy defaults; explicit pending/rejected/suspended values remain enforced.
  approvalStatus: user.approvalStatus || 'approved',
  accountStatus: user.accountStatus || 'active',
  deliveryStats: user.deliveryStats || { ordersDelivered: 0 },
  deletionRequest: user.deletionRequest ? { status: user.deletionRequest.status, requestedAt: user.deletionRequest.requestedAt } : null,
});

export const normalizePhone = (value) => value.replace(/[\s().-]/g, '');
const normalizeFlexiblePhone = (value) => {
  const cleaned = normalizePhone(String(value ?? ''));
  if (/^0[1-9]\d{9}$/.test(cleaned)) return cleaned.slice(1);
  return cleaned;
};
const phoneLookupVariants = (normalized) => {
  const variants = new Set([normalized]);
  if (/^[6-9]\d{9}$/.test(normalized)) {
    variants.add(`+91${normalized}`);
    variants.add(`91${normalized}`);
  } else if (/^\+91[6-9]\d{9}$/.test(normalized)) {
    variants.add(normalized.slice(3));
    variants.add(normalized.slice(1));
  } else if (/^91[6-9]\d{9}$/.test(normalized)) {
    variants.add(normalized.slice(2));
    variants.add(`+${normalized}`);
  }
  return [...variants];
};
const formatApiError = (error) => {
  if (error instanceof z.ZodError) {
    const messages = error.issues
      .map((issue) => (issue.message || '').trim())
      .filter(Boolean);
    if (messages.length) return [...new Set(messages)].join('. ');
  }
  return error?.message || 'Request failed';
};
export const phoneSchema = z.string().transform(normalizePhone)
  .refine((value) => /^\+?[1-9]\d{7,14}$/.test(value), 'phone must be a valid international number');
const supplierPhoneSchema = z.string().transform(normalizeFlexiblePhone)
  .refine((value) => /^\+?[1-9]\d{7,14}$/.test(value), 'Enter a valid 10-digit phone number');
const locationSchema = z.object({ latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180) });
const registrationSchema = z.object({
  name: z.string().trim().min(2), phone: phoneSchema, phoneVerificationToken: z.string().min(32), address: z.string().max(1000).optional(),
  password: z.string().min(6), avatarUrl: cloudinaryUrl.or(z.literal('')).optional(), city:z.string().trim().max(100).optional(), area: serviceAreaSchema.optional(), state: z.string().trim().min(2).max(80).optional(), district: z.string().trim().min(2).max(100).optional(), block: z.string().trim().min(2).max(100).optional(),
  latitude: z.number().finite().min(-90).max(90).optional(), longitude: z.number().finite().min(-180).max(180).optional(),
  location: locationSchema.optional(), role: z.enum(['retailer', 'customer', 'delivery']).default('retailer'),
}).superRefine((value, ctx) => {
  if ((value.latitude === undefined) !== (value.longitude === undefined) && !value.location) ctx.addIssue({ code: 'custom', message: 'latitude and longitude must be provided together', path: ['location'] });
  if (['retailer', 'delivery'].includes(value.role)) {
    for (const field of ['area', 'state', 'district', 'block']) if (!value[field]) ctx.addIssue({ code: 'custom', message: `${field} is required for seller and delivery accounts`, path: [field] });
  }
});
export const profileUpdateSchema = z.object({
  city:z.string().trim().max(100).optional(),
  name: z.string().min(2).optional(),
  phone: phoneSchema.optional(),
  address: z.string().max(1000).optional(),
  avatarUrl: cloudinaryUrl.or(z.literal('')).optional(),
}).strict();
export const adminAccountUpdateSchema = profileUpdateSchema.extend({
  area: z.string().trim().refine((value) => SAMASTIPUR_SERVICE_AREAS.includes(value), 'Address is outside the Samastipur service area').optional(),
}).refine((body) => Object.keys(body).length > 0, 'At least one account field must be updated');
export const adminRetailerUpdateSchema = adminAccountUpdateSchema;
export const accountStatusSchema = z.enum(['active', 'suspended']);

const authLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many failed login attempts. Please try again in 15 minutes.' },
});
const authRegisterLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again in 15 minutes.' },
});

app.post('/api/auth/register', authRegisterLimiter, async (req, res) => {
  try {
    const body = registrationSchema.parse(req.body);
    const settings = await AppSetting.findOne({ key: 'locations' }).lean();
    const locations = settings ? settings.locations : DEFAULT_LOCATIONS;
    if (body.role !== 'customer' || body.state || body.district || body.block) {
      const state = locations.find((item) => item.state === body.state && item.enabled);
      const district = state?.districts?.find((item) => item.name === body.district && item.enabled);
      const block = district?.blocks?.find((item) => item.name === body.block && item.enabled);
      if (!block) return res.status(400).json({ error: 'Selected state, district or block is unavailable' });
    }
    const verificationHash = createHash('sha256').update(body.phoneVerificationToken).digest('hex');
    const verifiedPhone = await OtpChallenge.findOneAndUpdate(
      { destination: body.phone, purpose: 'registration', consumedAt: { $ne: null }, registrationTokenHash: verificationHash, registrationTokenExpiresAt: { $gt: new Date() } },
      { $unset: { registrationTokenHash: 1, registrationTokenExpiresAt: 1 } },
      { returnDocument: 'after' },
    );
    if (!verifiedPhone) return res.status(403).json({ error: 'Please verify your phone with a new OTP before creating an account' });
    const location = body.location || (body.latitude !== undefined ? { latitude: body.latitude, longitude: body.longitude } : {});
    const user = await User.create({
      name: body.name,
      phone: body.phone,
      address: body.address || '',
      avatarUrl: body.avatarUrl || '',
      city: body.city || '',
      area: body.area || '',
      state: body.state || '',
      district: body.district || '',
      block: body.block || '',
      role: body.role,
      ...location,
      passwordHash: await hash(body.password),
      approvalStatus: ['retailer', 'delivery'].includes(body.role) ? 'pending' : 'approved',
      locationUpdatedAt: location.latitude !== undefined ? new Date() : undefined,
    });
    res.status(201).json({ token: token(user), user: profile(user) });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/auth/login', authLoginLimiter, async (req, res) => {
  const { phone, password } = req.body || {};
  if (typeof phone !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'phone and password are required' });
  let normalizedPhone;
  try { normalizedPhone = supplierPhoneSchema.parse(phone); } catch { return res.status(400).json({ error: 'phone must be a valid international number' }); }
  let user = await User.findOne({ phone: normalizedPhone });
  if (!user) {
    const alts = phoneLookupVariants(normalizedPhone).filter((p) => p !== normalizedPhone);
    if (alts.length) user = await User.findOne({ phone: { $in: alts } });
  }
  if (!user || !(await compare(password, user.passwordHash || ''))) return res.status(401).json({ error: 'Invalid credentials' });
  if ((user.accountStatus || 'active') !== 'active') return res.status(403).json({ error: 'This account is suspended or deleted', code: 'ACCOUNT_INACTIVE' });
  const accountPending = ['retailer', 'delivery'].includes(user.role) && (user.approvalStatus || 'approved') !== 'approved';
  res.json({ token: token(user), user: profile(user), pending: accountPending, message: accountPending ? 'Your account is awaiting admin approval.' : undefined });
});

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const twoFactorConfigured = () => Boolean(config.twoFactor.apiKey);

const sendTwoFactorOtp = config.twoFactor.apiKey
  ? createTwoFactorSmsSender({ apiKey: config.twoFactor.apiKey, template: config.twoFactor.otpTemplate })
  : {
      async sendOtp() { throw new Error('2Factor API key is required'); },
      async verifyOtp() { throw new Error('2Factor API key is required'); },
    };

const otpSendLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many OTP requests. Try again in 15 minutes.' } });
const otpVerifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many OTP attempts. Try again in 15 minutes.' } });

async function sendOtp(req, res, purpose = 'registration') {
  if (!twoFactorConfigured()) return res.status(503).json({ error: '2Factor SMS OTP service is not configured on the server' });
  let destination;
  try { destination = phoneSchema.parse(purpose === 'password-reset' ? req.body?.phone : req.body?.destination); } catch { return res.status(400).json({ error: 'A valid phone number is required' }); }
  if (purpose === 'registration' && await User.exists({ phone: destination })) return res.status(409).json({ error: 'Phone number is already in use' });
  if (purpose === 'password-reset' && !await User.exists({ phone: destination, accountStatus: { $ne: 'deleted' } })) return res.status(404).json({ error: 'No account was found for this phone number' });
  const requestId = randomBytes(18).toString('hex');
  try {
    const { sessionId } = await sendTwoFactorOtp.sendOtp(destination);
    await OtpChallenge.create({ requestId, destination, purpose, providerSessionId: sessionId, expiresAt: new Date(Date.now() + OTP_TTL_MS) });
    return res.json({ ok: true, requestId, expiresInSeconds: OTP_TTL_MS / 1000, channel: 'sms' });
  } catch (error) {
    console.error('OTP send flow failed:', error.message);
    return res.status(error.status && error.status < 500 ? 502 : 503).json({ error: 'Unable to send SMS OTP right now' });
  }
}

async function consumeOtp(req, purpose) {
  const destination = phoneSchema.parse(String(req.body?.destination || req.body?.phone || ''));
  const requestId = String(req.body?.requestId || '').trim();
  const otp = String(req.body?.otp || '').trim();
  if (!requestId || !/^\d{4,8}$/.test(otp)) throw new Error('requestId, destination and otp are required');
  const challenge = await OtpChallenge.findOne({ requestId, destination, purpose, consumedAt: null });
  if (!challenge || challenge.expiresAt.getTime() <= Date.now()) throw new Error('otp_expired_or_not_found');
  challenge.attempts += 1;
  if (challenge.attempts > OTP_MAX_ATTEMPTS) { challenge.consumedAt = new Date(); await challenge.save(); throw new Error('too_many_attempts'); }
  try {
    await sendTwoFactorOtp.verifyOtp(challenge.providerSessionId, otp);
  } catch (error) {
    await challenge.save();
    if (error.status && error.status >= 500) throw new Error('otp_verification_unavailable');
    throw new Error(`invalid_otp:${OTP_MAX_ATTEMPTS - challenge.attempts}`);
  }
  challenge.consumedAt = new Date();
  const phoneVerificationToken = purpose === 'registration' ? randomBytes(32).toString('hex') : null;
  if (phoneVerificationToken) {
    challenge.registrationTokenHash = createHash('sha256').update(phoneVerificationToken).digest('hex');
    challenge.registrationTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
  }
  await challenge.save();
  return { destination, phoneVerificationToken };
}

async function verifyOtp(req, res) {
  try {
    const result = await consumeOtp(req, 'registration');
    return res.json({ ok: true, verified: true, destination: result.destination, channel: 'sms', phoneVerificationToken: result.phoneVerificationToken });
  } catch (error) {
    const message = error.message || 'Unable to verify OTP';
    const [code, remaining] = message.split(':');
    return res.status(400).json({ ok: false, error: code, ...(remaining ? { attemptsRemaining: Number(remaining) } : {}) });
  }
}

app.post('/api/auth/password/forgot', otpSendLimiter, createOtpSendHandler(sendOtp, 'password-reset'));
app.post('/api/auth/password/reset', otpVerifyLimiter, async (req, res) => {
  try {
    const newPassword = z.string().min(6).max(200).parse(req.body?.newPassword);
    const result = await consumeOtp(req, 'password-reset');
    const user = await User.findOne({ phone: result.destination, accountStatus: { $ne: 'deleted' } });
    if (!user) return res.status(404).json({ error: 'Account not found' });
    user.passwordHash = await hash(newPassword);
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    await user.save();
    return res.json({ ok: true, message: 'Password reset successfully. You can sign in now.' });
  } catch (error) {
    const message = error.message || 'Unable to reset password';
    const [code, remaining] = message.split(':');
    return res.status(400).json({ error: code, ...(remaining ? { attemptsRemaining: Number(remaining) } : {}) });
  }
});
app.post('/api/auth/otp/send', otpSendLimiter, createOtpSendHandler(sendOtp));
app.post('/api/auth/otp/verify', otpVerifyLimiter, verifyOtp);

const approvedDelivery = (req, res, next) => {
  if (['delivery','retailer'].includes(req.user.role) && (req.account.approvalStatus || 'approved') !== 'approved') return res.status(403).json({ error: 'Your account is awaiting admin approval', approvalStatus: req.account.approvalStatus || 'pending' });
  next();
};

app.post('/api/auth/logout', auth, async (req, res) => {
  await User.updateOne({ _id: req.user.sub }, { $inc: { sessionVersion: 1 }, $set: { fcmTokens: [] } });
  res.json({ ok: true });
});
app.put('/api/notifications/token', auth, allow('admin', 'retailer', 'customer', 'delivery', 'supplier'), async (req, res) => {
  try {
    const deviceToken = z.string().trim().min(20).max(8192).parse(req.body?.token);
    await registerDevice(req.user.sub, deviceToken);
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.delete('/api/notifications/token', auth, allow('admin', 'retailer', 'customer', 'delivery', 'supplier'), async (req, res) => {
  try {
    const deviceToken = z.string().trim().min(20).max(8192).parse(req.body?.token);
    await unregisterDevice(req.user.sub, deviceToken);
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

const testPushLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many test notifications. Try again in 10 minutes.' } });
app.post('/api/notifications/test', testPushLimiter, auth, allow('admin', 'retailer', 'customer', 'delivery', 'supplier'), async (req, res) => {
  try {
    const { sent, reason = null, codes = [] } = await sendTestPush(req.user.sub);
    res.json({ sent, reason, ...(req.user.role === 'admin' ? { codes } : {}) });
  } catch (error) {
    console.error('Test notification failed:', error.message);
    res.status(500).json({ error: 'Unable to send a test notification right now' });
  }
});

// ---------------------------------------------------------------------------
// Persistent in-app notifications (website + Android) with read/unread state.
// ---------------------------------------------------------------------------
app.get('/api/notifications', auth, async (req, res) => {
  try {
    const pagination = parsePagination(req);
    if (pagination?.error) return res.status(400).json({ error: pagination.error });
    const unread = `${req.query.unread || ''}`.trim().toLowerCase() === '1';
    const filter = { recipient: req.user.sub };
    if (unread) filter.readAt = null;
    const query = Notification.find(pagination ? withCursorFilter(filter, pagination) : filter).sort({ createdAt: -1, _id: -1 });
    if (!pagination) {
      const rows = await query.limit(50).lean();
      return res.json({ items: rows, nextCursor: null, hasMore: false, unreadCount: await Notification.countDocuments({ recipient: req.user.sub, readAt: null }) });
    }
    const rows = await query.limit(pagination.limit + 1).lean();
    const page = pageFromRows(rows, pagination);
    res.json({ ...page, unreadCount: await Notification.countDocuments({ recipient: req.user.sub, readAt: null }) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/notifications/unread-count', auth, async (req, res) => {
  try {
    res.json({ unreadCount: await Notification.countDocuments({ recipient: req.user.sub, readAt: null }) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.patch('/api/notifications/:id/read', auth, async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid notification ID' });
  const updated = await Notification.findOneAndUpdate(
    { _id: req.params.id, recipient: req.user.sub, readAt: null },
    { $set: { readAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) return res.status(404).json({ error: 'Notification not found' });
  res.json(updated);
});

app.post('/api/notifications/read-all', auth, async (req, res) => {
  await Notification.updateMany({ recipient: req.user.sub, readAt: null }, { $set: { readAt: new Date() } });
  res.json({ ok: true });
});

app.get('/api/users/me', auth, (req, res) => res.json(profile(req.account)));
app.post('/api/users/deletion-request', auth, allow('retailer', 'customer', 'delivery'), async (req, res) => {
  const existing = req.account.deletionRequest;
  if (existing && ['pending', 'processing'].includes(existing.status)) {
    return res.status(409).json({ error: 'An account deletion request is already in progress', deletionRequest: existing });
  }
  req.account.deletionRequest = { status: 'pending', requestedAt: new Date() };
  await req.account.save();
  res.status(201).json({ deletionRequest: profile(req.account).deletionRequest });
});

// --- Account deletion request administration (admin) ---
app.get('/api/admin/deletion-requests', auth, allow('admin'), async (_, res) => {
  const rows = await User.find({ role: { $in: ['retailer', 'customer', 'delivery'] }, 'deletionRequest.status': { $in: ['pending', 'processing'] }, accountStatus: { $ne: 'deleted' } })
    .select(deliveryProjection).sort({ 'deletionRequest.requestedAt': 1 }).lean();
  res.json({ requests: rows.map((row) => profile(row)) });
});
app.patch('/api/admin/deletion-requests/:id/reject', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid account ID' });
  const account = await User.findOneAndUpdate(
    { _id: req.params.id, role: { $in: ['retailer', 'customer', 'delivery'] }, 'deletionRequest.status': { $in: ['pending', 'processing'] } },
    { $set: { deletionRequest: null } },
    { returnDocument: 'after' },
  );
  if (!account) return res.status(404).json({ error: 'Pending deletion request not found' });
  res.json(profile(account));
});
app.patch('/api/admin/deletion-requests/:id/accept', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid account ID' });
  const account = await User.findOne({ _id: req.params.id, role: { $in: ['retailer', 'customer', 'delivery'] }, 'deletionRequest.status': { $in: ['pending', 'processing'] } });
  if (!account) return res.status(404).json({ error: 'Pending deletion request not found' });
  const userId = account._id;
  const phone = account.phone;
  const avatarUrl = account.avatarUrl;
  // Keep anonymised business records, but erase every personal link.
  await Order.updateMany({ retailer: userId }, { $set: { retailer: null, 'returnRequest.upiId': '' }, $unset: { 'returnRequest.reason': 1 } });
  await Order.updateMany({ deliveryAgent: userId, status: { $nin: ['delivered', 'cancelled'] } }, { $set: { deliveryAgent: null } });
  await Order.updateMany({ 'statusHistory.changedBy': userId }, { $set: { 'statusHistory.$[event].changedBy': null } }, { arrayFilters: [{ 'event.changedBy': userId }] });
  await ScratchCoupon.deleteMany({ retailer: userId });
  if (phone) await OtpChallenge.deleteMany({ destination: phone });
  const deletion = await User.deleteOne({ _id: userId });
  if (!deletion.deletedCount) return res.status(404).json({ error: 'Account not found' });
  if (avatarUrl) await destroyCloudinaryUrls([avatarUrl]);
  res.json({ ok: true, message: 'Account and personal data permanently deleted; anonymised order history is retained.' });
});

// --- Customer support contact (public read, admin write) ---
const DEFAULT_SUPPORT_PHONE = '9973094964';
const DEFAULT_SUPPORT_EMAIL = '';
app.get('/api/support-contact', async (_, res) => {
  const setting = await AppSetting.findOne({ key: 'support_contact' }).lean();
  res.json({ phone: setting?.supportPhone || DEFAULT_SUPPORT_PHONE, email: setting?.supportEmail || DEFAULT_SUPPORT_EMAIL });
});
app.put('/api/admin/support-contact', auth, allow('admin'), async (req, res) => {
  try {
    const body = z.object({
      phone: z.string().trim().regex(/^\+?[0-9]{10,15}$/, 'Enter a valid support phone number'),
      email: z.union([z.literal(''), z.string().trim().email('Enter a valid support email')]).default(''),
    }).parse(req.body);
    const saved = await AppSetting.findOneAndUpdate(
      { key: 'support_contact' },
      { $set: { supportPhone: body.phone, supportEmail: body.email } },
      { upsert: true, setDefaultsOnInsert: true, returnDocument: 'after', runValidators: true },
    ).lean();
    res.json({ phone: saved?.supportPhone || DEFAULT_SUPPORT_PHONE, email: saved?.supportEmail || DEFAULT_SUPPORT_EMAIL });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.patch('/api/users/me', auth, async (req, res) => {
  try {
    const body = profileUpdateSchema.parse(req.body);
    Object.assign(req.account, body);
    await req.account.save();
    res.json(profile(req.account));
  } catch (error) {
    if (error?.code === 11000 && (error?.keyPattern?.phone || error?.keyValue?.phone !== undefined)) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: error.message });
  }
});

const deliveryProjection = '-passwordHash -fcmTokens';
app.get('/api/admin/accounts/pending', auth, allow('admin'), async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const filter = { role: { $in: ['retailer','delivery'] }, approvalStatus: 'pending', accountStatus: { $ne: 'deleted' } };
  const query = User.find(pagination ? withCursorFilter(filter, pagination) : filter).select(deliveryProjection);
  if (!pagination) return res.json(await query.sort({ createdAt: -1 }).lean());
  const rows = await query.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean();
  res.json(pageFromRows(rows, pagination));
});
for (const [action, approvalStatus] of [['approve','approved'],['reject','rejected']]) {
  app.patch(`/api/admin/accounts/:id/${action}`, auth, allow('admin'), async (req,res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({error:'Invalid account ID'});
    const account = await User.findOneAndUpdate({_id:req.params.id, role:{$in:['retailer','delivery']}, accountStatus:{$ne:'deleted'}}, {$set:{approvalStatus}}, {returnDocument:'after'});
    if (!account) return res.status(404).json({error:'Account not found'});
    res.json(profile(account));
  });
}
app.get('/api/locations', async (_,res)=>{ const s=await AppSetting.findOne({key:'locations'}).lean(); res.json({locations:s?s.locations:DEFAULT_LOCATIONS, source:s?'admin':'lgd', observedOn:'2026-12-08'}); });
app.put('/api/admin/locations', auth, allow('admin'), async (req,res)=>{ try { const locations=z.array(z.object({state:z.string().trim().min(2),enabled:z.boolean(),districts:z.array(z.object({name:z.string().trim().min(2),enabled:z.boolean(),blocks:z.array(z.object({name:z.string().trim().min(1),enabled:z.boolean()}))}))})).parse(req.body?.locations); const setting=await AppSetting.findOneAndUpdate({key:'locations'},{$set:{locations}},{upsert:true,returnDocument:'after'}); res.json({locations:setting.locations}); } catch(e){res.status(400).json({error:e.message});} });
app.get('/api/admin/delivery-accounts/:id/history', auth, allow('admin'), partnerReport);
app.get('/api/admin/delivery-accounts', auth, allow('admin'), async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const filter = { role: 'delivery', accountStatus: { $ne: 'deleted' } };
  const query = User.find(pagination ? withCursorFilter(filter, pagination) : filter).select(deliveryProjection);
  if (!pagination) return res.json(await query.sort({ createdAt: -1 }).lean());
  const rows = await query.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean();
  res.json(pageFromRows(rows, pagination));
});
app.get('/api/admin/delivery-accounts/stats', auth, allow('admin'), async (_, res) => {
  const [counts, delivered] = await Promise.all([
    User.aggregate([{ $match: { role: 'delivery' } }, { $group: { _id: '$approvalStatus', count: { $sum: 1 } } }]),
    User.aggregate([{ $match: { role: 'delivery' } }, { $group: { _id: null, ordersDelivered: { $sum: { $ifNull: ['$deliveryStats.ordersDelivered', 0] } } } }]),
  ]);
  const statusCounts = Object.fromEntries(counts.map((item) => [item._id, item.count]));
  res.json({ total: Object.values(statusCounts).reduce((sum, count) => sum + count, 0), approved: statusCounts.approved || 0, pending: statusCounts.pending || 0, rejected: statusCounts.rejected || 0, ordersDelivered: delivered[0]?.ordersDelivered || 0 });
});
for (const [action, approvalStatus] of [['approve', 'approved'], ['reject', 'rejected']]) {
  app.patch(`/api/admin/delivery-accounts/:id/${action}`, auth, allow('admin'), async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid delivery account ID' });
    const account = await User.findOneAndUpdate({ _id: req.params.id, role: 'delivery', accountStatus: { $ne: 'deleted' } }, { $set: { approvalStatus } }, { returnDocument: 'after' });
    if (!account) return res.status(404).json({ error: 'Delivery account not found' });
    res.json(profile(account));
  });
}

app.get('/api/admin/delivery-accounts/:id/details', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid account ID' });
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const account = await User.findOne({ _id: req.params.id, role: 'delivery' }).select(deliveryProjection).lean();
  if (!account) return res.status(404).json({ error: 'Delivery account not found' });
  const filter = { deliveryAgent: account._id };
  const ordersQuery = Order.find(pagination ? withCursorFilter(filter, pagination) : filter).populate('retailer', 'name phone');
  const [rows, stats] = await Promise.all([
    pagination
      ? ordersQuery.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean()
      : ordersQuery.sort({ createdAt: -1 }).limit(100).lean(),
    Order.aggregate([
      { $match: filter },
      { $group: { _id: null, orderCount: { $sum: 1 }, deliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, activeCount: { $sum: { $cond: [{ $not: [{ $in: ['$status', ['delivered', 'cancelled']] }] }, 1, 0] } } } },
    ]),
  ]);
  const summary = { orderCount: stats[0]?.orderCount || 0, deliveredCount: stats[0]?.deliveredCount || 0, activeCount: stats[0]?.activeCount || 0 };
  if (!pagination) return res.json({ account: profile(account), summary, orders: rows });
  const page = pageFromRows(rows, pagination);
  res.json({ account: profile(account), summary, orders: page.items, nextCursor: page.nextCursor, hasMore: page.hasMore });
});

app.patch('/api/admin/delivery-accounts/:id/profile', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid delivery account ID' });
  try {
    const {city,...rest}=req.body;
    const body=city===undefined || Object.keys(rest).length ? adminAccountUpdateSchema.parse(rest) : {};
    if(city!==undefined) body.city=z.string().trim().max(100).parse(city);
    const account = await User.findOne({ _id: req.params.id, role: 'delivery', accountStatus: { $ne: 'deleted' } });
    if (!account) return res.status(404).json({ error: 'Delivery account not found' });
    Object.assign(account, body);
    await account.save();
    res.json(profile(account));
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: error.message });
  }
});

for (const rolePath of ['delivery-accounts']) {
  app.patch(`/api/admin/${rolePath}/:id/status`, auth, allow('admin'), async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid account ID' });
    try {
      const { accountStatus } = z.object({ accountStatus: accountStatusSchema }).strict().parse(req.body);
      const account = await User.findOneAndUpdate(
        { _id: req.params.id, role: 'delivery', accountStatus: { $ne: 'deleted' } },
        { $set: { accountStatus }, $inc: { sessionVersion: 1 }, $unset: { fcmTokens: 1 } },
        { returnDocument: 'after', runValidators: true },
      );
      if (!account) return res.status(404).json({ error: 'Delivery account not found' });
      res.json(profile(account));
    } catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.delete(`/api/admin/${rolePath}/:id`, auth, allow('admin'), async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid account ID' });
    const account = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'delivery', accountStatus: { $ne: 'deleted' } },
      { $set: { accountStatus: 'deleted', fcmTokens: [] }, $inc: { sessionVersion: 1 } },
      { returnDocument: 'after' },
    );
    if (!account) return res.status(404).json({ error: 'Delivery account not found' });
    await Order.updateMany({ deliveryAgent: account._id, status: { $nin: ['delivered', 'cancelled'] } }, { $set: { deliveryAgent: null } });
    res.json({ ok: true, account: profile(account), message: 'Account deactivated; order history is retained.' });
  });
}

const retailerOrderMatch = { status: { $nin: ['payment_pending', 'cancelled'] } };
const listAdminRetailers = async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const retailerFilter = { role: 'retailer' };
  const accountsQuery = User.find(pagination ? withCursorFilter(retailerFilter, pagination) : retailerFilter).select(deliveryProjection);
  const accounts = pagination
    ? await accountsQuery.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean()
    : await accountsQuery.sort({ createdAt: -1 }).lean();
  const page = pagination ? pageFromRows(accounts, pagination) : null;
  const visibleAccounts = page ? page.items : accounts;
  const ids = visibleAccounts.map((account) => account._id);
  const totals = ids.length ? await Order.aggregate([
    { $match: { retailer: { $in: ids }, ...retailerOrderMatch } },
    { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
    { $group: {
      _id: { retailer: '$retailer', order: '$_id' },
      totalPaise: { $first: { $ifNull: ['$totalPaise', 0] } },
      pieces: { $sum: { $multiply: [{ $ifNull: ['$items.quantity', 0] }, { $ifNull: ['$items.conversionUnits', 1] }] } },
      createdAt: { $first: '$createdAt' },
    } },
    { $group: {
      _id: '$_id.retailer', orderCount: { $sum: 1 }, totalSpentPaise: { $sum: '$totalPaise' },
      unitsPurchased: { $sum: '$pieces' }, lastOrderAt: { $max: '$createdAt' },
    } },
  ]) : [];
  const byRetailer = new Map(totals.map((entry) => [String(entry._id), entry]));
  const retailers = visibleAccounts.map((account) => {
    const summary = byRetailer.get(String(account._id)) || {};
    return {
      ...profile(account),
      orderCount: summary.orderCount || 0,
      totalSpentPaise: summary.totalSpentPaise || 0,
      unitsPurchased: summary.unitsPurchased || 0,
      lastOrderAt: summary.lastOrderAt || null,
    };
  });
  const [total, active, suspended, deleted, pending] = await Promise.all([
    User.countDocuments(retailerFilter),
    User.countDocuments({ ...retailerFilter, accountStatus: { $in: [null, 'active'] } }),
    User.countDocuments({ ...retailerFilter, accountStatus: 'suspended' }),
    User.countDocuments({ ...retailerFilter, accountStatus: 'deleted' }),
    User.countDocuments({ ...retailerFilter, approvalStatus: 'pending' }),
  ]);
  const counts = { total, active, suspended, deleted, pending };
  res.json({ count: counts.active, counts, retailers, ...(page ? { nextCursor: page.nextCursor, hasMore: page.hasMore } : {}) });
};
app.get('/api/admin/retailers', auth, allow('admin'), listAdminRetailers);
app.get('/api/admin/retailers/list', auth, allow('admin'), listAdminRetailers);

for (const [action, approvalStatus] of [['approve', 'approved'], ['reject', 'rejected']]) {
  app.patch(`/api/admin/retailers/:id/${action}`, auth, allow('admin'), async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid retailer ID' });
    const retailer = await User.findOneAndUpdate({ _id: req.params.id, role: 'retailer', accountStatus: { $ne: 'deleted' } }, { $set: { approvalStatus } }, { returnDocument: 'after' });
    if (!retailer) return res.status(404).json({ error: 'Retailer account not found' });
    res.json(profile(retailer));
  });
}

app.get('/api/admin/retailers/:id/orders', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid retailer ID' });
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const retailer = await User.findOne({ _id: req.params.id, role: 'retailer' }).select(deliveryProjection).lean();
  if (!retailer) return res.status(404).json({ error: 'Retailer not found' });
  const filter = { retailer: retailer._id, ...retailerOrderMatch };
  const ordersQuery = Order.find(pagination ? withCursorFilter(filter, pagination) : filter).populate('items.product', 'name imageUrl imageUrls');
  const [rows, summaries] = await Promise.all([
    pagination
      ? ordersQuery.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean()
      : ordersQuery.sort({ createdAt: -1 }).lean(),
    Order.aggregate([
      { $match: filter },
      { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
      { $group: { _id: '$_id', totalPaise: { $first: { $ifNull: ['$totalPaise', 0] } }, units: { $sum: { $multiply: [{ $ifNull: ['$items.quantity', 0] }, { $ifNull: ['$items.conversionUnits', 1] }] } } } },
      { $group: { _id: null, orderCount: { $sum: 1 }, totalSpentPaise: { $sum: '$totalPaise' }, unitsPurchased: { $sum: '$units' } } },
    ]),
  ]);
  const summary = summaries[0]
    ? { orderCount: summaries[0].orderCount, totalSpentPaise: summaries[0].totalSpentPaise, unitsPurchased: summaries[0].unitsPurchased }
    : { orderCount: 0, totalSpentPaise: 0, unitsPurchased: 0 };
  if (!pagination) return res.json({ retailer: profile(retailer), summary, orders: rows });
  const page = pageFromRows(rows, pagination);
  res.json({ retailer: profile(retailer), summary, orders: page.items, nextCursor: page.nextCursor, hasMore: page.hasMore });
});

app.patch('/api/admin/retailers/:id', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid retailer ID' });
  try {
    const body = adminAccountUpdateSchema.parse(req.body);
    const retailer = await User.findOne({ _id: req.params.id, role: 'retailer', accountStatus: { $ne: 'deleted' } });
    if (!retailer) return res.status(404).json({ error: 'Retailer not found' });
    Object.assign(retailer, body);
    await retailer.save();
    res.json(profile(retailer));
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: error.message });
  }
});

app.patch('/api/admin/retailers/:id/status', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid retailer ID' });
  try {
    const { accountStatus } = z.object({ accountStatus: accountStatusSchema }).strict().parse(req.body);
    const retailer = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'retailer', accountStatus: { $ne: 'deleted' } },
      { $set: { accountStatus }, $inc: { sessionVersion: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!retailer) return res.status(404).json({ error: 'Retailer not found' });
    res.json(profile(retailer));
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.delete('/api/admin/retailers/:id', auth, allow('admin'), async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid retailer ID' });
  const retailer = await User.findOne({ _id: req.params.id, role: 'retailer' });
  if (!retailer) return res.status(404).json({ error: 'Retailer not found' });
  const retailerId = retailer._id;
  const phone = retailer.phone;
  const avatarUrl = retailer.avatarUrl;

  // Keep financial/order records for business history, but erase their link to
  // the retailer and any retailer-supplied return details.
  await Order.updateMany(
    { retailer: retailerId },
    { $set: { retailer: null, 'returnRequest.upiId': '' }, $unset: { 'returnRequest.reason': 1 } },
  );
  await Order.updateMany(
    { 'statusHistory.changedBy': retailerId },
    { $set: { 'statusHistory.$[event].changedBy': null } },
    { arrayFilters: [{ 'event.changedBy': retailerId }] },
  );
  if (phone) await OtpChallenge.deleteMany({ destination: phone });
  const deletion = await User.deleteOne({ _id: retailerId, role: 'retailer' });
  if (!deletion.deletedCount) return res.status(404).json({ error: 'Retailer not found' });
  if (avatarUrl) await destroyCloudinaryUrls([avatarUrl]);
  res.json({ ok: true, message: 'Retailer account and phone data permanently deleted; order history is retained without retailer-identifying details.' });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_, file, callback) => {
    const filename = file.originalname.toLowerCase();
    const isJpeg = ['image/jpeg', 'image/jpg'].includes(file.mimetype) || /\.(jpe?g)$/.test(filename);
    const isPng = file.mimetype === 'image/png' || filename.endsWith('.png');
    const isWebp = file.mimetype === 'image/webp' || filename.endsWith('.webp');
    if (isJpeg || isPng || isWebp) return callback(null, true);
    const error = new Error('Upload exactly one JPG, JPEG, PNG, or WebP image');
    error.code = 'INVALID_IMAGE_TYPE';
    return callback(error);
  },
});
const customerAvatarLimit = rateLimit({
  windowMs: 60_000, limit: 6, keyGenerator: req => req.user.sub,
  skip: req => req.user.role !== 'customer',
  message: { error: 'Too many photo uploads. Try again in one minute.' },
});
function isValidImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp = buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return isJpeg || isPng || isWebp;
}
app.post('/api/uploads/image', auth, allow('admin', 'retailer', 'customer', 'supplier'), customerAvatarLimit, (req, res) => {
  upload.single('image')(req, res, (error) => {
    if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Image must be 5MB or smaller' : error.message || 'Upload exactly one JPG, JPEG, PNG, or WebP image', code: error.code || 'UPLOAD_INVALID' });
    if (!req.file) return res.status(400).json({ error: 'A JPG, JPEG, PNG, or WebP image is required' });
    if (!isValidImageBuffer(req.file.buffer)) {
      return res.status(400).json({ error: 'Invalid image file signature. Upload a genuine JPG, PNG, or WebP image.', code: 'INVALID_IMAGE_SIGNATURE' });
    }
    if (['customer', 'supplier'].includes(req.user.role) && req.body?.folder !== 'profiles') {
      return res.status(403).json({ error: 'Only profile photos can be uploaded for this account' });
    }
    if (!cloudinaryConfigured()) return res.status(503).json({ error: 'Cloudinary image storage is not configured on the server' });
    const folder = req.body?.folder === 'profiles' ? 'profiles' : 'products';
    let settled = false;
    const failUpload = (uploadError) => {
      if (settled) return;
      settled = true;
      const status = Number(uploadError?.http_code);
      const detail = `${uploadError?.name || ''} ${uploadError?.message || ''}`.toLowerCase();
      let code = 'CLOUDINARY_UPLOAD_FAILED';
      let message = 'Cloudinary image upload failed. Please try again.';
      if (status === 401 || /invalid signature|invalid api key|authentication failed/.test(detail)) {
        code = 'CLOUDINARY_AUTH_FAILED';
        message = 'Cloudinary authentication failed. The server administrator must check the Cloudinary credentials.';
      } else if (status === 404 || /unknown cloud|cloud name/.test(detail)) {
        code = 'CLOUDINARY_CONFIG_INVALID';
        message = 'Cloudinary configuration is invalid. The server administrator must check the cloud name.';
      } else if (status === 429) {
        code = 'CLOUDINARY_RATE_LIMITED';
        message = 'Cloudinary is temporarily rate-limiting uploads. Please try again later.';
      } else if (status === 400) {
        code = 'CLOUDINARY_IMAGE_REJECTED';
        message = 'Cloudinary rejected this image. Please try a JPEG, PNG, or WebP image under 5 MB.';
      }
      console.error('Cloudinary image upload failed:', { code, httpCode: Number.isFinite(status) ? status : null });
      if (!res.headersSent) res.status(502).json({ error: message, code });
    };
    const stream = cloudinary.uploader.upload_stream({
      resource_type: 'image',
      folder: `shiv-special-namkeen/${folder}`,
    }, (uploadError, result) => {
      if (settled) return;
      if (uploadError || !result?.secure_url) {
        return failUpload(uploadError || new Error('missing secure URL'));
      }
      settled = true;
      res.json({ url: result.secure_url, storage: 'cloudinary' });
    });
    stream.on('error', failUpload);
    stream.end(req.file.buffer);
  });
});


const destroyCloudinaryUrls = async (urls) => {
  if (!cloudinaryConfigured()) return;
  const unique = [...new Set((urls || []).filter((url) => typeof url === 'string' && url.startsWith('https://res.cloudinary.com/')) )];
  await Promise.all(unique.map(async (url) => {
    try {
      const marker = '/upload/'; const at = url.indexOf(marker);
      if (at < 0) return;
      let publicId = url.slice(at + marker.length).split('?')[0];
      publicId = publicId.replace(/^v\d+\//, '').replace(/\.[^.\/]+$/, '');
      await cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true });
    } catch (error) { console.warn('Cloudinary cleanup failed:', error.message); }
  }));
};

const scratchOfferInput = z.object({ enabled: z.boolean().default(false), minQuantity: z.number().int().nonnegative().default(0), minSpendPaise: z.number().int().nonnegative().default(0), rewardPaise: z.number().int().nonnegative().default(0) }).superRefine((offer, ctx) => {
  if (offer.enabled && offer.rewardPaise <= 0) ctx.addIssue({ code: 'custom', message: 'Scratch coupon reward must be greater than zero.', path: ['rewardPaise'] });
  if (offer.enabled && offer.minQuantity <= 0 && offer.minSpendPaise <= 0) ctx.addIssue({ code: 'custom', message: 'Set a minimum pack quantity or minimum product spend.', path: ['minQuantity'] });
});
const packageSchema = z.object({
  name: z.string().trim().min(1),
  units: z.number().int().positive(),
  pricePaise: z.number().int().positive(),
  // Price before discount and the supplier's rate, both for one pack.
  mrpPaise: z.number().int().nonnegative().optional(),
  costPaise: z.number().int().nonnegative().optional(),
  enabled: z.boolean().optional(),
  onlineScratchOffer: scratchOfferInput.default({ enabled: false, minQuantity: 0, minSpendPaise: 0, rewardPaise: 0 }),
  codScratchOffer: scratchOfferInput.default({ enabled: false, minQuantity: 0, minSpendPaise: 0, rewardPaise: 0 }),
});
const productSchema = z.object({
  deals: productDeals.optional(),
  name: z.string().trim().min(1),
  category: z.string().optional(),
  description: z.string().optional(),
  imageUrl: cloudinaryUrl.optional(),
  imageUrls: z.array(cloudinaryUrl).max(3).optional(),
  audience: z.enum(['retailer', 'customer', 'both']).default('retailer'),
  nonRefundable: z.boolean().default(false),
  scratchOffer: scratchOfferInput.default({ enabled: false, minQuantity: 0, minSpendPaise: 0, rewardPaise: 0 }),
  mrpPaise: z.number().int().nonnegative(),
  wholesalePricePaise: z.number().int().nonnegative().optional(),
  stockUnits: z.number().int().nonnegative().default(0),
  inStock: z.boolean().default(true),
  packaging: z.array(packageSchema).min(1),
});

// ---------------------------------------------------------------------------
// Dynamic Categories (public read, admin CRUD). Only real Admin-created
// Category documents are returned — no hardcoded or unmanaged dummy tags.
// ---------------------------------------------------------------------------
const categoryInputSchema = z.object({
  name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(80),
  description: z.preprocess((v) => (v == null ? '' : String(v)), z.string().trim().max(240)).default(''),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
  active: z.boolean().default(true),
});

async function listManagedCategories({ includeInactive = false, audience = '' } = {}) {
  const productFilter = { active: true };
  if (audience === 'customer') productFilter.audience = { $in: ['customer', 'both'] };
  else if (audience === 'retailer') productFilter.$or = [{ audience: 'retailer' }, { audience: 'both' }, { audience: { $exists: false } }];
  const [saved, productCounts] = await Promise.all([
    Category.find(includeInactive ? {} : { active: true }).sort({ sortOrder: 1, name: 1 }).lean(),
    Product.aggregate([
      { $match: productFilter },
      { $group: { _id: { $trim: { input: { $ifNull: ['$category', ''] } } }, count: { $sum: 1 } } },
    ]),
  ]);
  const countBySlug = new Map();
  for (const entry of productCounts) {
    const raw = String(entry._id || '').trim();
    if (!raw) continue;
    const slug = slugifyCategory(raw);
    if (!slug) continue;
    countBySlug.set(slug, (countBySlug.get(slug) || 0) + entry.count);
  }
  return saved.map((cat) => ({
    id: cat._id.toString(),
    name: cat.name,
    slug: cat.slug,
    description: cat.description || '',
    sortOrder: Number(cat.sortOrder || 0),
    active: cat.active !== false,
    productCount: countBySlug.get(cat.slug) || 0,
    managed: true,
  }));
}

app.get('/api/categories', async (req, res) => {
  const audience = `${req.query.audience || ''}`.trim().toLowerCase();
  const items = await listManagedCategories({ includeInactive: false, audience });
  res.json({ categories: items });
});

app.get('/api/admin/categories', auth, allow('admin'), async (_, res) => {
  const items = await listManagedCategories({ includeInactive: true });
  res.json({ categories: items });
});

app.post('/api/admin/categories', auth, allow('admin'), async (req, res) => {
  try {
    const body = categoryInputSchema.parse(req.body);
    const slug = slugifyCategory(body.name);
    if (!slug) return res.status(400).json({ error: 'Enter a valid category name' });
    const created = await Category.create({ ...body, slug });
    res.status(201).json({
      id: created._id.toString(),
      name: created.name,
      slug: created.slug,
      description: created.description || '',
      sortOrder: created.sortOrder,
      active: created.active,
      managed: true,
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'A category with this name already exists' });
    res.status(400).json({ error: formatApiError(error) });
  }
});

app.patch('/api/admin/categories/:id', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid category ID' });
  try {
    const body = categoryInputSchema.partial().parse(req.body);
    const existing = await Category.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found' });
    const oldName = existing.name;
    if (body.name) {
      const nextSlug = slugifyCategory(body.name);
      if (!nextSlug) return res.status(400).json({ error: 'Enter a valid category name' });
      existing.name = body.name;
      existing.slug = nextSlug;
    }
    if (body.description !== undefined) existing.description = body.description;
    if (body.sortOrder !== undefined) existing.sortOrder = body.sortOrder;
    if (body.active !== undefined) existing.active = body.active;
    await existing.save();
    if (body.name && oldName !== existing.name) {
      const oldRegex = new RegExp(`^${escapeRegex(oldName)}$`, 'i');
      await Promise.all([
        Product.updateMany({ category: oldRegex }, { $set: { category: existing.name } }),
        User.updateMany({ role: 'supplier', categories: oldName }, { $set: { 'categories.$[c]': existing.name } }, { arrayFilters: [{ c: oldName }] }),
      ]);
    }
    res.json({
      id: existing._id.toString(),
      name: existing.name,
      slug: existing.slug,
      description: existing.description || '',
      sortOrder: existing.sortOrder,
      active: existing.active,
      managed: true,
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'A category with this name already exists' });
    res.status(400).json({ error: formatApiError(error) });
  }
});

app.delete('/api/admin/categories/:id', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid category ID' });
  const deleted = await Category.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Category not found' });
  const nameRe = new RegExp(`^${escapeRegex(deleted.name)}$`, 'i');
  await User.updateMany({ role: 'supplier' }, { $pull: { categories: nameRe } }).catch(() => {});
  res.json({ ok: true, id: deleted._id.toString(), name: deleted.name });
});

// ---------------------------------------------------------------------------
// Admin-only Supplier / Farmhouse account management. Suppliers cannot
// self-register; Admin creates their account with phone, password, name,
// address, optional factory/farmhouse name and supplied categories.
// ---------------------------------------------------------------------------
const optTrimStr = (max) => z.preprocess((v) => (v == null ? '' : String(v)), z.string().trim().max(max));
const supplierCreateSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name must be at least 2 characters').max(120),
  phone: supplierPhoneSchema,
  password: z.string().min(6, 'Password must be at least 6 characters').max(200),
  address: z.string().trim().min(2, 'Address must be at least 2 characters').max(1000),
  factoryName: optTrimStr(140).optional().default(''),
  city: optTrimStr(100).optional().default(''),
  area: optTrimStr(100).optional().default(''),
  categories: z.preprocess(
    (v) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []),
    z.array(z.string().min(1).max(80)).max(50),
  ).optional().default([]),
  avatarUrl: z.preprocess((v) => (v == null ? '' : String(v).trim()), cloudinaryUrl.or(z.literal(''))).optional().default(''),
}).strict();

const supplierUpdateSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name must be at least 2 characters').max(120).optional(),
  phone: supplierPhoneSchema.optional(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(200).optional(),
  address: z.string().trim().min(2, 'Address must be at least 2 characters').max(1000).optional(),
  factoryName: optTrimStr(140).optional(),
  city: optTrimStr(100).optional(),
  area: optTrimStr(100).optional(),
  categories: z.preprocess(
    (v) => (v === undefined ? undefined : (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : [])),
    z.array(z.string().min(1).max(80)).max(50).optional(),
  ),
  avatarUrl: z.preprocess((v) => (v === undefined ? undefined : (v == null ? '' : String(v).trim())), cloudinaryUrl.or(z.literal('')).optional()),
}).strict();

app.get('/api/admin/suppliers', auth, allow('admin'), async (req, res) => {
  const filter = { role: 'supplier', accountStatus: { $ne: 'deleted' } };
  const search = `${req.query.search || ''}`.trim();
  const category = `${req.query.category || ''}`.trim();
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: re }, { phone: re }, { address: re }, { factoryName: re }, { categories: re }];
  }
  if (category) {
    filter.categories = new RegExp(`^${escapeRegex(category)}$`, 'i');
  }
  const accounts = await User.find(filter).select(deliveryProjection).sort({ createdAt: -1 }).lean();
  const ids = accounts.map((a) => a._id);
  const stats = ids.length ? await Order.aggregate([
    { $match: { supplier: { $in: ids }, status: { $ne: 'payment_pending' } } },
    { $group: {
      _id: '$supplier',
      totalAssigned: { $sum: 1 },
      pendingPacking: { $sum: { $cond: [{ $eq: ['$status', 'packing_assigned'] }, 1, 0] } },
      packedCount: { $sum: { $cond: [{ $in: ['$status', ['packed', 'assigned', 'dispatched', 'delivered']] }, 1, 0] } },
    } },
  ]) : [];
  const byId = new Map(stats.map((s) => [String(s._id), s]));
  const suppliers = accounts.map((a) => {
    const s = byId.get(String(a._id)) || {};
    return {
      ...profile(a),
      totalAssigned: s.totalAssigned || 0,
      pendingPacking: s.pendingPacking || 0,
      packedCount: s.packedCount || 0,
    };
  });
  res.json({ suppliers, count: suppliers.length });
});

app.post('/api/admin/suppliers', auth, allow('admin'), async (req, res) => {
  try {
    const body = supplierCreateSchema.parse(req.body);
    const uniqueCats = [...new Set(body.categories.map((c) => c.trim()).filter(Boolean))];
    const variants = phoneLookupVariants(body.phone);
    const existing = await User.findOne({ phone: { $in: variants } });
    if (existing) {
      if (existing.role === 'supplier' && existing.accountStatus === 'deleted') {
        existing.name = body.name;
        existing.phone = body.phone;
        existing.address = body.address;
        existing.factoryName = body.factoryName;
        existing.city = body.city;
        existing.area = body.area;
        existing.categories = uniqueCats;
        existing.avatarUrl = body.avatarUrl;
        existing.passwordHash = await hash(body.password);
        existing.approvalStatus = 'approved';
        existing.accountStatus = 'active';
        existing.sessionVersion = (existing.sessionVersion || 0) + 1;
        await existing.save();
        return res.status(201).json(profile(existing));
      }
      return res.status(409).json({
        error: `Phone number ${body.phone} is already registered (${existing.role} account). Please use a different phone number.`,
      });
    }
    const user = await User.create({
      name: body.name,
      phone: body.phone,
      address: body.address,
      factoryName: body.factoryName,
      city: body.city,
      area: body.area,
      categories: uniqueCats,
      avatarUrl: body.avatarUrl,
      passwordHash: await hash(body.password),
      role: 'supplier',
      approvalStatus: 'approved',
      accountStatus: 'active',
    });
    res.status(201).json(profile(user));
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: formatApiError(error) });
  }
});

app.patch('/api/admin/suppliers/:id', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid supplier ID' });
  try {
    const body = supplierUpdateSchema.parse(req.body);
    const account = await User.findOne({ _id: req.params.id, role: 'supplier', accountStatus: { $ne: 'deleted' } });
    if (!account) return res.status(404).json({ error: 'Supplier account not found' });
    if (body.name !== undefined) account.name = body.name;
    if (body.phone !== undefined) account.phone = body.phone;
    if (body.address !== undefined) account.address = body.address;
    if (body.factoryName !== undefined) account.factoryName = body.factoryName;
    if (body.city !== undefined) account.city = body.city;
    if (body.area !== undefined) account.area = body.area;
    if (body.avatarUrl !== undefined) account.avatarUrl = body.avatarUrl;
    if (body.categories !== undefined) account.categories = [...new Set(body.categories.map((c) => c.trim()).filter(Boolean))];
    if (body.password) {
      account.passwordHash = await hash(body.password);
      account.sessionVersion = (account.sessionVersion || 0) + 1;
    }
    await account.save();
    res.json(profile(account));
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: formatApiError(error) });
  }
});

app.patch('/api/admin/suppliers/:id/status', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid supplier ID' });
  try {
    const { accountStatus } = z.object({ accountStatus: accountStatusSchema }).strict().parse(req.body);
    const account = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'supplier', accountStatus: { $ne: 'deleted' } },
      { $set: { accountStatus }, $inc: { sessionVersion: 1 }, $unset: { fcmTokens: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!account) return res.status(404).json({ error: 'Supplier account not found' });
    res.json(profile(account));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/admin/suppliers/:id', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid supplier ID' });
  const account = await User.findOneAndUpdate(
    { _id: req.params.id, role: 'supplier', accountStatus: { $ne: 'deleted' } },
    { $set: { accountStatus: 'deleted', fcmTokens: [] }, $inc: { sessionVersion: 1 } },
    { returnDocument: 'after' },
  );
  if (!account) return res.status(404).json({ error: 'Supplier account not found' });
  await Order.updateMany(
    { supplier: account._id, status: 'packing_assigned' },
    { $set: { supplier: null, status: 'confirmed' } },
  );
  res.json({ ok: true, account: profile(account), message: 'Supplier deactivated; completed packing history is retained.' });
});

app.get('/api/products/public', async (req, res) => {
  // Guests and the public storefront only see the customer catalogue.
  // Seller / retailer catalogue products appear after a retailer signs in.
  const filter = { active: true, audience: { $in: ['customer', 'both'] } };
  const category = `${req.query.category || ''}`.trim();
  if (category && category.toLowerCase() !== 'all') {
    filter.category = { $regex: `^${escapeRegex(category)}$`, $options: 'i' };
  }
  const products = await Product.find(filter).select('-stockUnits -wholesalePricePaise -deals.retailer').sort({ name: 1 }).lean();
  res.json(products);
});

app.get('/api/products', auth, allow('admin', 'retailer', 'customer'), async (req, res) => {
  const pagination = parsePagination(req, 'product');
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const filter = { active: true };
  const audience = `${req.query.audience || ''}`.trim();
  const search = `${req.query.search || ''}`.trim();
  const category = `${req.query.category || ''}`.trim();
  const minPrice = Number.parseInt(`${req.query.minPricePaise || ''}`, 10);
  const maxPrice = Number.parseInt(`${req.query.maxPricePaise || ''}`, 10);
  if (req.user.role === 'retailer') filter.$or = [{ audience: 'retailer' }, { audience: 'both' }, { audience: { $exists: false } }];
  else if (req.user.role === 'customer') filter.audience = { $in: ['customer', 'both'] };
  else if (['customer', 'retailer'].includes(audience)) filter.audience = { $in: [audience, 'both'] };
  if (category && category.toLowerCase() !== 'all') {
    filter.category = { $regex: `^${escapeRegex(category)}$`, $options: 'i' };
  }
  if (search) {
    const safeSearch = escapeRegex(search);
    filter.$and = [{ $or: [{ name: { $regex: safeSearch, $options: 'i' } }, { category: { $regex: safeSearch, $options: 'i' } }] }];
  }
  if (Number.isInteger(minPrice) || Number.isInteger(maxPrice)) {
    filter.mrpPaise = {};
    if (Number.isInteger(minPrice)) filter.mrpPaise.$gte = minPrice;
    if (Number.isInteger(maxPrice)) filter.mrpPaise.$lte = maxPrice;
  }
  const query = Product.find(pagination ? withCursorFilter(filter, pagination) : filter);
  if (['retailer', 'customer'].includes(req.user.role)) query.select('-stockUnits -wholesalePricePaise -deals.' + (req.user.role === 'customer' ? 'retailer' : 'customer'));
  if (!pagination) return res.json(await query.sort({ name: 1 }).lean());
  const rows = await query.sort({ name: 1, _id: 1 }).limit(pagination.limit + 1).lean();
  const page = pageFromRows(rows, pagination);
  if (req.user.role === 'admin' && !pagination.cursor) {
    const [customerCount, retailerCount] = await Promise.all([
      Product.countDocuments({ ...filter, audience: { $in: ['customer', 'both'] } }),
      Product.countDocuments({ ...filter, audience: { $in: ['retailer', 'both'] } }),
    ]);
    page.customerCount = customerCount;
    page.retailerCount = retailerCount;
  }
  res.json(page);
});
app.post('/api/products', auth, allow('admin'), async (req, res) => {
  try {
    const input = productSchema.parse(req.body);
    input.packaging = mergePackRates([], input.packaging);
    const product = await Product.create(input);
    res.status(201).json(product);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.patch('/api/products/:id', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid product ID' });
  try {
    const body = productSchema.partial().strict().parse(req.body);
    const before = await Product.findOne({ _id: req.params.id, active: true }).lean();
    if (!before) return res.status(404).json({ error: 'Product not found' });
    if (body.packaging) body.packaging = mergePackRates(before.packaging, body.packaging);
    const update = { $set: body };
    if (Object.prototype.hasOwnProperty.call(body, 'imageUrls')) {
      if (body.imageUrls.length) update.$set.imageUrl = body.imageUrls[0];
      else update.$unset = { imageUrl: 1 };
    }
    const product = await Product.findOneAndUpdate({ _id: req.params.id, active: true }, update, { returnDocument: 'after', runValidators: true });
    const beforeUrls = before.imageUrls?.length ? before.imageUrls : (before.imageUrl ? [before.imageUrl] : []);
    const afterUrls = body.imageUrls ?? beforeUrls;
    await destroyCloudinaryUrls(beforeUrls.filter((url) => !afterUrls.includes(url)));
    res.json(product);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.delete('/api/products/:id', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid product ID' });
  const product = await Product.findByIdAndDelete(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  await destroyCloudinaryUrls(product.imageUrls?.length ? product.imageUrls : (product.imageUrl ? [product.imageUrl] : []));
  res.json({ ok: true, product });
});

const couponFields = z.object({ code: z.string().trim().min(2).max(40), name: z.string().trim().min(2).max(80), discountPaise: z.number().int().positive(), minOrderPaise: z.number().int().nonnegative().default(0), startsAt: z.coerce.date(), endsAt: z.coerce.date(), active: z.boolean().default(true) });
const couponInput = couponFields.refine((v) => v.endsAt > v.startsAt, 'End date must be after start date');
const couponPublic = (coupon) => ({ id: coupon._id, code: coupon.code, name: coupon.name, discountPaise: coupon.discountPaise, minOrderPaise: coupon.minOrderPaise, startsAt: coupon.startsAt, endsAt: coupon.endsAt, active: coupon.active, type: coupon.type || 'regular' });
const scratchPublic = (coupon) => ({ id: coupon._id, code: coupon.code, name: 'Scratch reward', discountPaise: coupon.discountPaise, minOrderPaise: coupon.minOrderPaise, startsAt: coupon.createdAt, endsAt: null, active: !coupon.usedAt && !coupon.reservedOrder, type: 'scratch' });
app.get('/api/coupons/available', auth, allow('retailer', 'customer'), async (req, res) => { const now = new Date(); const [coupons, scratch] = await Promise.all([Coupon.find({ active: true, startsAt: { $lte: now }, endsAt: { $gte: now } }).sort({ discountPaise: -1 }).lean(), ScratchCoupon.find({ retailer: req.user.sub, usedAt: null, reservedOrder: null }).sort({ discountPaise: -1, createdAt: -1 }).lean()]); res.json({ coupons: [...coupons.map(couponPublic), ...scratch.map(scratchPublic)] }); });
app.get('/api/admin/scratch-coupon-rule', auth, allow('admin'), async (_, res) => { try { const rule = await AppSetting.findOne({ key: 'scratch_coupon_rule' }).lean(); res.json({ enabled: rule?.enabled || false, minOrderPaise: rule?.minOrderPaise || 0, discountPaise: rule?.discountPaise || 0, persisted: Boolean(rule), updatedAt: rule?.updatedAt || null }); } catch (e) { res.status(503).json({ error: 'Scratch rule database read failed.' }); } });
app.put('/api/admin/scratch-coupon-rule', auth, allow('admin'), async (req, res) => { try { const body = z.object({ enabled: z.boolean(), minOrderPaise: z.number().int().nonnegative(), discountPaise: z.number().int().nonnegative() }).parse(req.body); if (body.enabled && body.discountPaise <= 0) return res.status(400).json({ error: 'Enabled scratch rewards need a discount greater than zero.' }); await AppSetting.findOneAndUpdate({ key: 'scratch_coupon_rule' }, { $set: body }, { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }); const persisted = await AppSetting.findOne({ key: 'scratch_coupon_rule' }).lean(); if (!persisted || persisted.enabled !== body.enabled || persisted.minOrderPaise !== body.minOrderPaise || persisted.discountPaise !== body.discountPaise) return res.status(503).json({ error: 'Scratch rule was not confirmed in MongoDB.' }); res.json({ enabled: persisted.enabled, minOrderPaise: persisted.minOrderPaise, discountPaise: persisted.discountPaise, persisted: true, updatedAt: persisted.updatedAt }); } catch (e) { console.error('Scratch rule save failed:', e); res.status(400).json({ error: e.message }); } });
app.get('/api/admin/coupons', auth, allow('admin'), async (_, res) => res.json({ coupons: (await Coupon.find().sort({ createdAt: -1 }).lean()).map(couponPublic) }));
const scratchAdminPublic = (coupon) => ({ ...scratchPublic(coupon), retailer: coupon.retailer?.name || coupon.retailer?.phone || `${coupon.retailer || ''}`, sourceOrder: coupon.sourceOrder?.orderNo || `${coupon.sourceOrder || ''}`, usedAt: coupon.usedAt, reservedOrder: coupon.reservedOrder });
app.get('/api/admin/scratch-coupons', auth, allow('admin'), async (_, res) => { const rows = await ScratchCoupon.find().populate('retailer', 'name phone').populate('sourceOrder', 'orderNo').sort({ createdAt: -1 }).lean(); res.json({ coupons: rows.map(scratchAdminPublic) }); });
app.patch('/api/admin/scratch-coupons/:id', auth, allow('admin'), async (req, res) => { if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid coupon ID' }); try { const body = z.object({ discountPaise: z.number().int().positive(), minOrderPaise: z.number().int().nonnegative() }).partial().parse(req.body); const coupon = await ScratchCoupon.findByIdAndUpdate(req.params.id, body, { returnDocument: 'after', runValidators: true }).populate('retailer', 'name phone').populate('sourceOrder', 'orderNo'); if (!coupon) return res.status(404).json({ error: 'Scratch coupon not found' }); res.json(scratchAdminPublic(coupon.toObject())); } catch (e) { res.status(400).json({ error: e.message }); } });
app.delete('/api/admin/scratch-coupons/:id', auth, allow('admin'), async (req, res) => { if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid coupon ID' }); const coupon = await ScratchCoupon.findByIdAndDelete(req.params.id); if (!coupon) return res.status(404).json({ error: 'Scratch coupon not found' }); res.json({ ok: true }); });
app.post('/api/admin/coupons', auth, allow('admin'), async (req, res) => { try { const body = couponInput.parse(req.body); const coupon = await Coupon.create({ ...body, code: body.code.toUpperCase() }); res.status(201).json(couponPublic(coupon.toObject())); } catch (error) { res.status(400).json({ error: error.message }); } });
app.patch('/api/admin/coupons/:id', auth, allow('admin'), async (req, res) => { if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid coupon ID' }); try { const body = couponFields.partial().parse(req.body); if (body.code) body.code = body.code.toUpperCase(); if (body.startsAt && body.endsAt && body.endsAt <= body.startsAt) return res.status(400).json({ error: 'End date must be after start date' }); const coupon = await Coupon.findByIdAndUpdate(req.params.id, body, { returnDocument: 'after', runValidators: true }); if (!coupon) return res.status(404).json({ error: 'Coupon not found' }); res.json(couponPublic(coupon.toObject())); } catch (error) { res.status(400).json({ error: error.message }); } });
app.delete('/api/admin/coupons/:id', auth, allow('admin'), async (req, res) => { if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid coupon ID' }); const coupon = await Coupon.findByIdAndDelete(req.params.id); if (!coupon) return res.status(404).json({ error: 'Coupon not found' }); res.json({ ok: true }); });

app.get('/api/dashboard-summary', auth, allow('retailer', 'customer'), async (req, res) => {
  const audienceFilter = req.user.role === 'customer' ? { active: true, audience: { $in: ['customer', 'both'] } } : { active: true, $or: [{ audience: 'retailer' }, { audience: 'both' }, { audience: { $exists: false } }] };
  const [productCount, orderCount] = await Promise.all([
    Product.countDocuments(audienceFilter),
    Order.countDocuments({ retailer: req.user.sub, status: { $ne: 'payment_pending' } }),
  ]);
  res.json({ productCount, orderCount });
});

app.get('/api/admin/dashboard-summary', auth, allow('admin'), async (_, res) => {
  const [productCount, orderCount, supplierCount, categoryCount, packingAssignedCount, packedReadyCount] = await Promise.all([
    Product.countDocuments({ active: true }),
    Order.countDocuments({ status: { $ne: 'payment_pending' } }),
    User.countDocuments({ role: 'supplier', accountStatus: 'active' }),
    Category.countDocuments({ active: true }),
    Order.countDocuments({ status: 'packing_assigned' }),
    Order.countDocuments({ status: 'packed' }),
  ]);
  res.json({ productCount, orderCount, supplierCount, categoryCount, packingAssignedCount, packedReadyCount });
});

// ---------------------------------------------------------------------------
// Finance Management. Verified online collections and actually-collected COD
// payments are the only collected revenue; completed refunds are
// gateway-confirmed online refunds plus admin-confirmed cash refunds.
//   Net Collected = (online collected + cash collected) - completed refunds
// Pending refunds are shown separately and never netted into completed
// figures; net collection is never labelled as business profit.
// ---------------------------------------------------------------------------
app.get('/api/admin/finance-summary', auth, allow('admin'), async (req, res) => {
  try {
    const range = presetRange(req.query.range) || customRange(req.query.from, req.query.to) || istDayRange(req.query.date);
    const summary = await financeSummary({ range });
    const [legacy] = await Order.aggregate([
      { $match: { status: { $ne: 'payment_pending' }, ...(range ? { createdAt: range } : {}) } },
      { $group: {
        _id: null,
        deliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
        deliveredPieces: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, { $reduce: { input: { $ifNull: ['$items', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: [{ $ifNull: ['$$this.quantity', 0] }, { $ifNull: ['$$this.conversionUnits', 1] }] }] } } }, 0] } },
        pendingCount: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'cancelled']] }, 0, 1] } },
        pendingPaise: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'cancelled']] }, 0, { $ifNull: ['$totalPaise', 0] }] } },
      } },
    ]);
    res.json({
      ...summary,
      deliveredCount: legacy?.deliveredCount || 0,
      deliveredPaise: summary.cashCollectedPaise + summary.onlineCollectedPaise,
      deliveredPieces: legacy?.deliveredPieces || 0,
      cancelledPaise: 0,
      cancelledCount: summary.cancelledOrders || 0,
      pendingCount: legacy?.pendingCount || 0,
      pendingPaise: legacy?.pendingPaise || 0,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Financial transaction ledger with date filters (Asia/Kolkata).
app.get('/api/admin/finance/ledger', auth, allow('admin'), async (req, res) => {
  try {
    const pagination = parsePagination(req);
    if (pagination?.error) return res.status(400).json({ error: pagination.error });
    const filter = {};
    const type = `${req.query.type || ''}`.trim();
    if (type) filter.transactionType = type;
    const orderNumber = `${req.query.orderNumber || ''}`.trim();
    if (orderNumber) filter.orderNumber = { $regex: escapeRegex(orderNumber), $options: 'i' };
    const range = presetRange(req.query.range) || customRange(req.query.from, req.query.to);
    if (range) filter.occurredAt = range;
    const query = FinancialTransaction.find(pagination ? withCursorFilter(filter, pagination) : filter)
      .sort({ occurredAt: -1, _id: -1 });
    if (!pagination) return res.json(await query.limit(100).lean());
    const rows = await query.limit(pagination.limit + 1).lean();
    res.json(pageFromRows(rows, pagination));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ---------------------------------------------------------------------------
// Admin payment management. Collected revenue is calculated from verified
// PaymentTransaction records (never from order status alone) so payments,
// refunds and multiple attempts are never double-counted.
// ---------------------------------------------------------------------------
const istDayRange = (date) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '').trim());
  if (!match) return null;
  return { $gte: new Date(`${match[0]}T00:00:00+05:30`), $lte: new Date(`${match[0]}T23:59:59.999+05:30`) };
};

app.get('/api/admin/payments/summary', auth, allow('admin'), async (req, res) => {
  const range = istDayRange(req.query.date);
  const txnMatch = range ? { createdAt: range } : {};
  const [payments, refunds, reviewQueue, webhookFailures] = await Promise.all([
    PaymentTransaction.aggregate([
      { $match: txnMatch },
      { $group: {
        _id: null,
        totalCount: { $sum: 1 },
        successCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'payment_success'] }, 1, 0] } },
        successPaise: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'payment_success'] }, '$amountPaise', 0] } },
        pendingCount: { $sum: { $cond: [{ $in: ['$paymentStatus', ['payment_pending', 'payment_processing']] }, 1, 0] } },
        failedCount: { $sum: { $cond: [{ $in: ['$paymentStatus', ['payment_failed', 'payment_cancelled']] }, 1, 0] } },
        expiredCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'payment_expired'] }, 1, 0] } },
        manualReviewCount: { $sum: { $cond: [{ $eq: ['$reconciliationStatus', 'manual_review'] }, 1, 0] } },
      } },
    ]),
    RefundTransaction.aggregate([
      { $match: txnMatch },
      { $group: {
        _id: null,
        refundPendingCount: { $sum: { $cond: [{ $in: ['$status', ['requested', 'refund_pending']] }, 1, 0] } },
        refundPendingPaise: { $sum: { $cond: [{ $in: ['$status', ['requested', 'refund_pending']] }, '$amountPaise', 0] } },
        refundSuccessCount: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } },
        refundSuccessPaise: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, '$amountPaise', 0] } },
        refundFailedCount: { $sum: { $cond: [{ $in: ['$status', ['failed', 'manual_review']] }, 1, 0] } },
      } },
    ]),
    PaymentTransaction.countDocuments({ ...txnMatch, paymentStatus: { $in: ['payment_pending', 'payment_processing'] }, reconciliationStatus: 'manual_review' }),
    WebhookEvent.countDocuments({ processingError: { $ne: '' } }),
  ]);
  const cod = await Order.aggregate([
    { $match: { paymentMethod: 'cod', status: { $nin: ['payment_pending', 'cancelled'] }, ...(range ? { createdAt: range } : {}) } },
    { $group: {
      _id: null,
      codOrdersCount: { $sum: 1 },
      codOutstandingPaise: { $sum: { $cond: [{ $ne: ['$status', 'delivered'] }, { $ifNull: ['$totalPaise', 0] }, 0] } },
      codCollectedPaise: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, { $ifNull: ['$totalPaise', 0] }, 0] } },
    } },
  ]);
  const p = payments[0] || {};
  const r = refunds[0] || {};
  const c = cod[0] || {};
  res.json({
    totalCount: p.totalCount || 0,
    successCount: p.successCount || 0,
    successPaise: p.successPaise || 0,
    pendingCount: p.pendingCount || 0,
    failedCount: p.failedCount || 0,
    expiredCount: p.expiredCount || 0,
    manualReviewCount: reviewQueue,
    webhookIssueCount: webhookFailures,
    refundPendingCount: r.refundPendingCount || 0,
    refundPendingPaise: r.refundPendingPaise || 0,
    refundSuccessCount: r.refundSuccessCount || 0,
    refundSuccessPaise: r.refundSuccessPaise || 0,
    refundFailedCount: r.refundFailedCount || 0,
    codOrdersCount: c.codOrdersCount || 0,
    codOutstandingPaise: c.codOutstandingPaise || 0,
    codCollectedPaise: c.codCollectedPaise || 0,
    // Net collected = verified gateway captures minus gateway-confirmed refunds.
    netCollectedPaise: (p.successPaise || 0) - (r.refundSuccessPaise || 0),
    ...(range ? { date: String(req.query.date).trim() } : {}),
  });
});

app.get('/api/admin/payments', auth, allow('admin'), async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const filter = {};
  const search = `${req.query.search || ''}`.trim();
  if (search) {
    const safeSearch = escapeRegex(search);
    filter.$or = [
      { orderNumber: { $regex: safeSearch, $options: 'i' } },
      { cashfreeOrderId: { $regex: safeSearch, $options: 'i' } },
      { cashfreePaymentId: { $regex: safeSearch, $options: 'i' } },
    ];
  }
  const status = `${req.query.paymentStatus || ''}`.trim();
  if (status) filter.paymentStatus = status;
  const range = istDayRange(req.query.date);
  if (range) filter.createdAt = range;
  const query = PaymentTransaction.find(pagination ? withCursorFilter(filter, pagination) : filter).sort({ createdAt: -1, _id: -1 });
  if (!pagination) return res.json(await query.lean());
  const rows = await query.limit(pagination.limit + 1).lean();
  res.json(pageFromRows(rows, pagination));
});

app.get('/api/admin/refunds', auth, allow('admin'), async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const filter = {};
  const search = `${req.query.search || ''}`.trim();
  if (search) {
    const safeSearch = escapeRegex(search);
    filter.$or = [
      { orderNumber: { $regex: safeSearch, $options: 'i' } },
      { internalRefundId: { $regex: safeSearch, $options: 'i' } },
      { cashfreeRefundId: { $regex: safeSearch, $options: 'i' } },
    ];
  }
  const range = istDayRange(req.query.date);
  if (range) filter.createdAt = range;
  const query = RefundTransaction.find(pagination ? withCursorFilter(filter, pagination) : filter).sort({ createdAt: -1, _id: -1 });
  if (!pagination) return res.json(await query.lean());
  const rows = await query.limit(pagination.limit + 1).lean();
  res.json(pageFromRows(rows, pagination));
});

// Admin can refresh/reconcile a payment, but can never manually mark an
// unverified online payment as successful — only the gateway decides.
app.post('/api/admin/payments/:id/refresh', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid payment ID' });
  try {
    const txn = await PaymentTransaction.findById(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Payment transaction not found' });
    const result = await confirmOnlinePayment({ orderId: txn.internalOrderId, actorId: req.user.sub, source: 'admin' });
    if (['failed', 'expired', 'cancelled'].includes(result.status)) {
      const order = await Order.findOne({ _id: txn.internalOrderId, status: 'payment_pending', paymentMethod: 'upi' });
      if (order) await releasePendingOrder({ order, terminalStatus: result.status, source: 'admin', actorId: req.user.sub });
    }
    await recordPaymentAudit({ entity: 'payment', entityRef: txn.orderNumber, action: 'admin_refresh', amountPaise: txn.amountPaise, source: 'admin', actorId: req.user.sub, details: `result ${result.status}` });
    const refreshed = await PaymentTransaction.findById(req.params.id);
    res.json({ ok: true, result: result.status, transaction: refreshed });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to refresh payment' });
  }
});

app.post('/api/admin/refunds/:id/refresh', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid refund ID' });
  try {
    const refund = await RefundTransaction.findById(req.params.id);
    if (!refund) return res.status(404).json({ error: 'Refund transaction not found' });
    const result = await refreshRefundStatus({ refundId: refund });
    await recordPaymentAudit({ entity: 'refund', entityRef: refund.internalRefundId, action: 'admin_refresh', amountPaise: refund.amountPaise, source: 'admin', actorId: req.user.sub, details: `result ${result.status}` });
    res.json({ ok: true, result: result.status, refund: await RefundTransaction.findById(req.params.id) });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to refresh refund' });
  }
});

// ---------------------------------------------------------------------------
// Refund Management dashboard. Unified view across online (Cashfree) refunds
// and manual cash refunds, with Asia/Kolkata date filters and server-side
// pagination. Mobile numbers are masked; no banking details are exposed.
// ---------------------------------------------------------------------------
const REFUND_TAB_FILTERS = Object.freeze({
  all: {},
  pending: { 'returnRequest.status': { $in: ['requested', 'accepted', 'picked_up', 'received', 'refund_pending'] } },
  online: { 'returnRequest.refundMethod': { $in: ['online', 'upi'] } },
  cash: { 'returnRequest.refundMethod': 'cash' },
  successful: { 'returnRequest.status': { $in: ['refunded', 'paid'] } },
  failed: { 'returnRequest.status': 'rejected' },
  awaiting_receipt: { 'returnRequest.status': { $in: ['accepted', 'picked_up'] } },
  awaiting_cash: { 'returnRequest.status': 'received', 'returnRequest.refundMethod': 'cash' },
  manual_review: { 'returnRequest.status': { $in: ['refund_pending', 'received'] } },
  history: { 'returnRequest.status': { $in: ['refunded', 'paid', 'rejected'] } },
});

function maskPhone(phone) {
  const raw = String(phone || '').replace(/[^0-9]/g, '');
  if (raw.length < 4) return '••••';
  return `••••••${raw.slice(-4)}`;
}

function refundDateField(dateBasis) {
  switch (String(dateBasis || '').toLowerCase()) {
    case 'initiated': return 'returnRequest.refundInitiatedAt';
    case 'completed': return 'returnRequest.refundedAt';
    case 'requested':
    default: return 'returnRequest.requestedAt';
  }
}

function refundRecordPublic(order) {
  const rr = order.returnRequest || {};
  return {
    orderId: order._id,
    orderNumber: order.orderNo,
    customerName: order.retailer?.name || '',
    customerPhoneMasked: maskPhone(order.retailer?.phone),
    originalOrderAmountPaise: order.totalPaise || 0,
    paidAmountPaise: rr.refundAmountPaise || order.totalPaise || 0,
    refundAmountPaise: rr.refundAmountPaise || order.totalPaise || 0,
    originalPaymentMethod: order.paymentMethod === 'upi' ? 'Online (Cashfree)' : 'Cash on Delivery',
    refundMethod: isOnlineRefund(rr.refundMethod) ? 'online' : (rr.refundMethod || ''),
    returnReason: rr.reason || '',
    returnRequestedAt: rr.requestedAt || null,
    productReceivedAt: rr.receivedAt || null,
    refundInitiatedAt: rr.refundInitiatedAt || null,
    refundCompletedAt: rr.refundedAt || null,
    status: rr.status || 'none',
    refundReference: rr.refundReference || '',
    cashfreeRefundReference: isOnlineRefund(rr.refundMethod) ? (rr.refundReference || '') : '',
    processedByAdmin: rr.processedBy ? { id: rr.processedBy, name: rr.processedBy?.name || '' } : null,
    deliveryPartner: rr.pickupAgent ? { id: rr.pickupAgent, name: rr.pickupAgent?.name || '' } : null,
    adminNote: rr.adminNote || '',
    statusEvents: (rr.events || []).map((e) => ({ status: e.status, note: e.note, at: e.at })),
    orderStatus: order.status,
    createdAt: order.createdAt,
  };
}

function buildRefundFilter(req) {
  const filter = { 'returnRequest.status': { $ne: 'none' }, status: { $ne: 'payment_pending' } };
  const tab = REFUND_TAB_FILTERS[`${req.query.tab || 'all'}`.toLowerCase()];
  Object.assign(filter, tab ?? {});
  const search = `${req.query.search || ''}`.trim();
  if (search) {
    const safeSearch = escapeRegex(search);
    filter.$or = [
      { orderNo: { $regex: safeSearch, $options: 'i' } },
      { 'returnRequest.refundReference': { $regex: safeSearch, $options: 'i' } },
    ];
  }
  const orderNumber = `${req.query.orderNumber || ''}`.trim();
  if (orderNumber) filter.orderNo = { $regex: escapeRegex(orderNumber), $options: 'i' };
  const refundReference = `${req.query.refundReference || ''}`.trim();
  if (refundReference) filter['returnRequest.refundReference'] = { $regex: escapeRegex(refundReference), $options: 'i' };
  const paymentMethod = `${req.query.paymentMethod || ''}`.trim().toLowerCase();
  if (paymentMethod) filter.paymentMethod = paymentMethod;
  const refundMethod = `${req.query.refundMethod || ''}`.trim().toLowerCase();
  if (refundMethod === 'online') filter['returnRequest.refundMethod'] = { $in: ['online', 'upi'] };
  else if (refundMethod) filter['returnRequest.refundMethod'] = refundMethod;
  const status = `${req.query.status || ''}`.trim().toLowerCase();
  if (status) filter['returnRequest.status'] = status;
  const customer = `${req.query.customer || ''}`.trim();
  const mobile = `${req.query.mobile || ''}`.replace(/[^0-9]/g, '');
  if (customer || mobile) {
    const userQuery = {};
    if (customer) userQuery.name = { $regex: escapeRegex(customer), $options: 'i' };
    if (mobile) userQuery.phone = { $regex: escapeRegex(mobile) };
    // Admin filters by customer name/mobile — resolved through the users
    // collection so the order query stays indexed.
    return User.find(userQuery).select('_id').limit(200).lean()
      .then((users) => ({ ...filter, retailer: { $in: users.map((u) => u._id) } }));
  }
  return Promise.resolve(filter);
}

app.get('/api/admin/refunds/records', auth, allow('admin'), async (req, res) => {
  try {
    const pagination = parsePagination(req);
    if (pagination?.error) return res.status(400).json({ error: pagination.error });
    let filter = await buildRefundFilter(req);
    const range = presetRange(req.query.range) || customRange(req.query.from, req.query.to);
    if (range) filter[refundDateField(req.query.dateBasis)] = range;
    if (pagination) filter = withCursorFilter(filter, pagination);
    const query = Order.find(filter).sort({ createdAt: -1, _id: -1 })
      .populate('retailer', 'name phone')
      .populate('returnRequest.pickupAgent', 'name')
      .populate('returnRequest.processedBy', 'name');
    if (!pagination) {
      const rows = await query.limit(100).lean();
      return res.json({ items: rows.map(refundRecordPublic), nextCursor: null, hasMore: false });
    }
    const rows = await query.limit(pagination.limit + 1).lean();
    const page = pageFromRows(rows, pagination);
    res.json({ ...page, items: page.items.map(refundRecordPublic) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/admin/refunds/:orderId/details', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.orderId)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const order = await Order.findOne({ _id: req.params.orderId, 'returnRequest.status': { $ne: 'none' } })
      .populate('retailer', 'name phone address area role state district city block')
      .populate('returnRequest.pickupAgent', 'name phone')
      .populate('returnRequest.processedBy', 'name')
      .lean();
    if (!order) return res.status(404).json({ error: 'Refund record not found' });
    const gatewayRefunds = await RefundTransaction.find({ orderId: order._id }).sort({ createdAt: -1 }).limit(10).lean();
    res.json({
      record: refundRecordPublic(order),
      gatewayRefunds: gatewayRefunds.map((r) => ({
        internalRefundId: r.internalRefundId, cashfreeRefundId: r.cashfreeRefundId,
        amountPaise: r.amountPaise, status: r.status, reason: r.reason,
        requestedAt: r.requestedAt, completedAt: r.completedAt, failureReason: r.failureReason,
      })),
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/admin/refunds/summary', auth, allow('admin'), async (req, res) => {
  try {
    const now = new Date();
    const todayRange = { $gte: istDayStart(now), $lt: now };
    const monthRange = { $gte: istMonthStart(now), $lt: now };
    const base = { 'returnRequest.status': { $ne: 'none' }, status: { $ne: 'payment_pending' } };
    const [all, today, month, gateway] = await Promise.all([
      Order.aggregate([{ $match: base }, { $group: {
        _id: null,
        totalRefundPaise: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['refunded', 'paid']] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
        pendingPaise: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['requested', 'accepted', 'picked_up', 'received', 'refund_pending']] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
        successfulPaise: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['refunded']] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
        cashPaise: { $sum: { $cond: [{ $eq: ['$returnRequest.status', 'paid'] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
        onlinePaise: { $sum: { $cond: [{ $and: [{ $in: ['$returnRequest.refundMethod', ['online', 'upi']] }, { $eq: ['$returnRequest.status', 'refunded'] }] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
        totalReturns: { $sum: 1 },
        awaitingReceipt: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['accepted', 'picked_up']] }, 1, 0] } },
        awaitingCash: { $sum: { $cond: [{ $and: [{ $eq: ['$returnRequest.status', 'received'] }, { $eq: ['$returnRequest.refundMethod', 'cash'] }] }, 1, 0] } },
        underReview: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['refund_pending', 'received']] }, 1, 0] } },
      } }]),
      Order.aggregate([{ $match: { ...base, 'returnRequest.requestedAt': todayRange } }, { $group: {
        _id: null,
        refundPaise: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['refunded', 'paid']] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
      } }]),
      Order.aggregate([{ $match: { ...base, 'returnRequest.requestedAt': monthRange } }, { $group: {
        _id: null,
        refundPaise: { $sum: { $cond: [{ $in: ['$returnRequest.status', ['refunded', 'paid']] }, { $ifNull: ['$returnRequest.refundAmountPaise', '$totalPaise'] }, 0] } },
      } }]),
      RefundTransaction.aggregate([{ $group: {
        _id: null,
        failedPaise: { $sum: { $cond: [{ $in: ['$status', ['failed', 'manual_review']] }, '$amountPaise', 0] } },
      } }]),
    ]);
    const a = all[0] || {};
    res.json({
      totalRefundPaise: a.totalRefundPaise || 0,
      todayRefundPaise: today[0]?.refundPaise || 0,
      monthRefundPaise: month[0]?.refundPaise || 0,
      pendingRefundPaise: a.pendingPaise || 0,
      successfulRefundPaise: (a.successfulPaise || 0) + (a.cashPaise || 0),
      failedRefundPaise: gateway[0]?.failedPaise || 0,
      onlineRefundPaise: a.onlinePaise || 0,
      cashRefundPaise: a.cashPaise || 0,
      totalReturnRequests: a.totalReturns || 0,
      awaitingProductReceipt: a.awaitingReceipt || 0,
      awaitingCashRefund: a.awaitingCash || 0,
      refundsUnderReview: a.underReview || 0,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

const geoKeys = ['state','district','city','block','area'];
app.get('/api/admin/order-locations',auth,allow('admin'),async (_req,res)=>{
  const rows=await User.aggregate([
    {$match:{role:{$in:['customer','retailer']}}},
    {$group:{_id:Object.fromEntries(geoKeys.map(k=>[k,'$'+k]))}},
    {$replaceRoot:{newRoot:'$_id'}}
  ]);
  res.json(rows);
});
async function applyOrderLocation(req,filter){
  if(req.user.role!=='admin') return;
  const terms=Object.fromEntries(geoKeys.filter(k=>typeof req.query[k]==='string' && req.query[k]).map(k=>[k,req.query[k]]));
  if(Object.keys(terms).length) filter.retailer={$in:await User.distinct('_id',{role:{$in:['customer','retailer']},...terms})};
}

app.get('/api/orders', auth, approvedDelivery, async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const scope = `${req.query.scope || ''}`.trim().toLowerCase();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(`${req.query.date || ''}`.trim()) ? `${req.query.date}`.trim() : '';
  let query;
  if (['retailer', 'customer'].includes(req.user.role)) {
    query = { retailer: req.user.sub };
  } else if (req.user.role === 'supplier') {
    query = { supplier: req.user.sub, status: { $ne: 'payment_pending' } };
    const stage = `${req.query.stage || ''}`.trim();
    if (stage && orderStatuses.safeParse(stage).success) query.status = stage;
  } else if (req.user.role === 'delivery') {
    query = scope === 'returns'
      ? { 'returnRequest.pickupAgent': req.user.sub, 'returnRequest.status': { $in: ['accepted', 'picked_up'] } }
      : { $or: [{ deliveryAgent: req.user.sub, status: { $in: ['confirmed', 'packed', 'assigned', 'dispatched', 'delivered'] } }, { 'returnRequest.pickupAgent': req.user.sub, 'returnRequest.status': { $in: ['accepted', 'picked_up'] } }] };
  } else if (scope === 'returns') {
    // Admin returns section: every order with an active return request (these are delivered orders).
    query = { 'returnRequest.status': { $in: ['requested','accepted','rejected','picked_up','received','refund_pending','paid','refunded'] }, status: { $ne: 'payment_pending' } };
  } else if (scope === 'all' || date) {
    // Admin history view: all statuses, optionally bounded to one day (Asia/Kolkata).
    query = { status: { $ne: 'payment_pending' } };
  } else {
    // Admin default: work-in-progress orders only; dispatched/delivered orders move to the date view.
    query = { status: { $nin: ['payment_pending', 'dispatched', 'delivered'] } };
  }
  if (date && req.user.role === 'admin') {
    query.createdAt = { $gte: new Date(`${date}T00:00:00+05:30`), $lte: new Date(`${date}T23:59:59.999+05:30`) };
  }
  if (req.user.role === 'admin' && req.query.stage) {
    const stage = String(req.query.stage);
    if (scope === 'returns' && query['returnRequest.status'].$in.includes(stage)) query['returnRequest.status'] = stage;
    else if (scope === 'all' && orderStatuses.safeParse(stage).success) query.status = stage;
    else return res.status(400).json({error:'Invalid order filter'});
  }
  const search = `${req.query.search || ''}`.trim();
  if (search && ['admin', 'supplier'].includes(req.user.role)) {
    const safeSearch = escapeRegex(search);
    query.$or = [{ orderNo: { $regex: safeSearch, $options: 'i' } }, { 'items.name': { $regex: safeSearch, $options: 'i' } }];
  }
  await applyOrderLocation(req,query);
  if(req.user.role==='admin' && req.query.work==='active' && scope!=='returns')
    query.status={$in:['pending','confirmed','packing_assigned','packed','assigned']};
  const filter = pagination ? withCursorFilter(query, pagination) : query;
  const ordersQuery = Order.find(filter)
    .populate('retailer', 'name phone address area role state district city block')
    .populate('supplier', 'name phone address factoryName categories')
    .populate('deliveryAgent', 'name phone area address')
    .populate('items.product', 'name category imageUrl imageUrls');
  const present = req.user.role === 'supplier' ? supplierOrderView : (order) => order;
  if (!pagination) return res.json((await ordersQuery.sort({ createdAt: -1 }).lean()).map(present));
  const rows = await ordersQuery.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean();
  const page = pageFromRows(rows, pagination);
  res.json({ ...page, items: page.items.map(present) });
});

app.get('/api/orders/summary', auth, approvedDelivery, async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(`${req.query.date || ''}`.trim()) ? `${req.query.date}`.trim() : '';
  const dateFilter = date && req.user.role === 'admin'
    ? { createdAt: { $gte: new Date(`${date}T00:00:00+05:30`), $lte: new Date(`${date}T23:59:59.999+05:30`) } }
    : {};
  // Aggregations do not implicitly cast string IDs like find() does.
  if (req.user.role === 'delivery') {
    const agent = Order.schema.path('deliveryAgent').cast(req.user.sub);
    const [counts, returnsCount] = await Promise.all([
      Order.aggregate([
        { $match: { deliveryAgent: agent, status: { $in: ['confirmed','packed','assigned','dispatched','delivered'] } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Order.countDocuments({ 'returnRequest.pickupAgent': agent, 'returnRequest.status': { $in: ['accepted','picked_up'] } }),
    ]);
    const byStatus = Object.fromEntries(counts.map(c => [c._id,c.count]));
    const dispatchedCount = byStatus.dispatched || 0;
    const deliveredCount = byStatus.delivered || 0;
    const activeCount = (byStatus.confirmed || 0) + (byStatus.packed || 0) + (byStatus.assigned || 0) + dispatchedCount;
    return res.json({ totalCount: activeCount + deliveredCount, activeCount, dispatchedCount, deliveredCount, cancelledCount: 0, returnsCount });
  }
  if (req.user.role === 'supplier') {
    const sup = Order.schema.path('supplier').cast(req.user.sub);
    const counts = await Order.aggregate([
      { $match: { supplier: sup, status: { $ne: 'payment_pending' } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const byStatus = Object.fromEntries(counts.map((c) => [c._id, c.count]));
    const pendingPackingCount = byStatus.packing_assigned || 0;
    const packedCount = byStatus.packed || 0;
    const completedCount = (byStatus.assigned || 0) + (byStatus.dispatched || 0) + (byStatus.delivered || 0);
    const totalCount = Object.values(byStatus).reduce((sum, n) => sum + n, 0);
    return res.json({
      totalCount,
      pendingPackingCount,
      packedCount,
      completedCount,
      activeCount: pendingPackingCount,
      dispatchedCount: (byStatus.assigned || 0) + (byStatus.dispatched || 0),
      deliveredCount: byStatus.delivered || 0,
      cancelledCount: byStatus.cancelled || 0,
      returnsCount: 0,
    });
  }
  const filter = ['retailer', 'customer'].includes(req.user.role)
    ? { retailer: Order.schema.path('retailer').cast(req.user.sub) }
    : { status: { $ne: 'payment_pending' }, ...dateFilter };
  await applyOrderLocation(req,filter);
  const rows = await Order.aggregate([
    { $match: filter },
    { $group: { _id: null, totalCount: { $sum: 1 }, activeCount: { $sum: { $cond: [{ $in: ['$status', ['pending', 'confirmed', 'packing_assigned', 'packed', 'assigned']] }, 1, 0] } }, packingCount: { $sum: { $cond: [{ $eq: ['$status', 'packing_assigned'] }, 1, 0] } }, dispatchedCount: { $sum: { $cond: [{ $eq: ['$status', 'dispatched'] }, 1, 0] } }, deliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } }, returnsCount: { $sum: { $cond: [{ $ne: [{ $ifNull: ['$returnRequest.status', 'none'] }, 'none'] }, 1, 0] } } } },
  ]);
  const summary = rows[0] || { totalCount: 0, activeCount: 0, packingCount: 0, dispatchedCount: 0, deliveredCount: 0, cancelledCount: 0, returnsCount: 0 };
  if (req.user.role === 'admin') {
    // The Returns tab is independent of the Orders date filter.
    summary.openReturnsCount = await Order.countDocuments({
      ...(filter.retailer ? {retailer:filter.retailer} : {}),
      status: 'delivered',
      'returnRequest.status': { $in: ['requested', 'accepted', 'picked_up', 'received', 'refund_pending'] },
    });
  }
  res.json(summary);
});

const orderRequestSchema = z.object({
  expectedTotalPaise:z.number().int().positive().optional(),
  items: z.array(z.object({
    productId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid product ID'),
    packaging: z.string().trim().min(1),
    quantity: z.number().int().positive().max(1000),
  })).min(1).max(100),
  paymentMethod: z.enum(['cod', 'upi']).default('cod'),
  couponCode: z.string().trim().max(40).optional(),
});

app.post('/api/orders/quote', auth, allow('retailer', 'customer'), (req,res)=>checkoutOrder(req,res,true));
app.post('/api/orders', auth, allow('retailer', 'customer'), (req,res)=>checkoutOrder(req,res,false));
async function checkoutOrder(req,res,quote) {
  const decremented = [];
  try {
    const body = orderRequestSchema.parse(req.body);
    const ids = [...new Set(body.items.map((item) => item.productId))];
    const products = await Product.find({ _id: { $in: ids }, active: true, audience: { $in: [req.user.role, 'both'] } });
    const snapshots = [];
    const stockDemand = new Map();
    let totalPaise = 0;
    for (const requestItem of body.items) {
      const product = products.find((candidate) => candidate._id.toString() === requestItem.productId);
      if (product?.inStock === false) return res.status(409).json({ error: `${product.name} is currently marked out of stock.` });
      const pack = product?.packaging.find((candidate) => candidate.name === requestItem.packaging && candidate.enabled !== false);
      if (!product || !pack) return res.status(400).json({ error: 'Invalid product or package option' });
      const units = pack.units * requestItem.quantity;
      stockDemand.set(product._id.toString(), (stockDemand.get(product._id.toString()) || 0) + units);
      totalPaise += pack.pricePaise * requestItem.quantity;
      const chosen = scratchOfferForPayment(pack, body.paymentMethod);
      const packOffer = chosen?.toObject?.() || chosen || {};
      const legacyOffer = product.scratchOffer?.toObject?.() || product.scratchOffer || {};
      const selectedOffer = packOffer.enabled === true ? packOffer : (legacyOffer.enabled === true ? legacyOffer : packOffer);
      snapshots.push({ product: product._id, name: product.name, imageUrl: product.imageUrl || product.imageUrls?.[0] || '', imageUrls: product.imageUrls?.length ? product.imageUrls : (product.imageUrl ? [product.imageUrl] : []), packaging: pack.name, quantity: requestItem.quantity, unitPricePaise: pack.pricePaise, unitMrpPaise: packMrpPaise(product, pack), unitCostPaise: packCostPaise(product, pack), conversionUnits: pack.units, nonRefundable: product.nonRefundable === true, scratchOffer: { enabled: selectedOffer.enabled === true, minQuantity: Number(selectedOffer.minQuantity || 0), minSpendPaise: Number(selectedOffer.minSpendPaise || 0), rewardPaise: Number(selectedOffer.rewardPaise || 0) } });
    }

    const productDiscountPaise=productSavings(products,snapshots,req.user.role);
    totalPaise-=productDiscountPaise;
    let discountPaise = 0; let couponCode = '';
    let appliedScratchCoupon = null;
    if (body.couponCode) {
      const code = body.couponCode.toUpperCase();
      const coupon = await Coupon.findOne({ code, active: true, startsAt: { $lte: new Date() }, endsAt: { $gte: new Date() } });
      appliedScratchCoupon = coupon ? null : await ScratchCoupon.findOne({ code, retailer: req.user.sub, usedAt: null, reservedOrder: null });
      if (!coupon && !appliedScratchCoupon) throw Object.assign(new Error('Coupon is invalid, expired, or already used'), { statusCode: 400 });
      const min = coupon?.minOrderPaise ?? appliedScratchCoupon.minOrderPaise;
      if (totalPaise < min) throw Object.assign(new Error(`Minimum order for this coupon is ₹${min / 100}`), { statusCode: 400 });
      discountPaise = Math.min(coupon?.discountPaise ?? appliedScratchCoupon.discountPaise, totalPaise); couponCode = code; totalPaise -= discountPaise;
    }
    // Server-side maximum order amount guard (paise, integer arithmetic only).
    if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) throw Object.assign(new Error('Order amount is invalid'), { statusCode: 400 });
    if (totalPaise > config.payments.maxOrderPaise) throw Object.assign(new Error(`Maximum order amount is ₹${Math.floor(config.payments.maxOrderPaise / 100)}. Please split large orders or contact support.`), { statusCode: 400 });
    discountPaise+=productDiscountPaise;
    if(quote) return res.json({totalPaise,discountPaise,productDiscountPaise});
    if(body.expectedTotalPaise!=null && body.expectedTotalPaise!==totalPaise)
      return res.status(409).json({error:'Prices or offers changed. Please review the cart again.'});
    for (const [productId, units] of stockDemand) {
      const product = products.find((candidate) => candidate._id.toString() === productId);
      if (product.inStock === false) throw Object.assign(new Error(`${product.name} is currently marked out of stock.`), { statusCode: 409 });
      // Stock unit counts are optional; decrement opportunistically only when tracked.
      const dec = await Product.updateOne({ _id: productId, active: true, inStock: { $ne: false }, stockUnits: { $gte: units } }, { $inc: { stockUnits: -units } });
      if (dec.modifiedCount === 1) decremented.push({ productId, units });
    }

    const orderNo = createOrderNumber();
    const initialStatus = body.paymentMethod === 'upi' ? 'payment_pending' : 'confirmed';
    const order = await Order.create({ orderNo, retailer: req.user.sub, items: snapshots, totalPaise, productDiscountPaise, discountPaise, couponCode, paymentMethod: body.paymentMethod, status: initialStatus, statusHistory: [{ status: initialStatus, note: initialStatus === 'confirmed' ? 'Order placed and auto-confirmed' : 'Payment started', changedBy: req.user.sub }] });
    if (appliedScratchCoupon) await ScratchCoupon.updateOne({ _id: appliedScratchCoupon._id, usedAt: null, reservedOrder: null }, body.paymentMethod === 'upi' ? { $set: { reservedOrder: order._id } } : { $set: { usedAt: new Date() } });
    // COD orders qualify immediately; online orders qualify after Cashfree verification.
    let scratchCoupon = null;
    if (body.paymentMethod === 'cod') {
      scratchCoupon = await createScratchCouponForOrder(order);
      notifyRetailerOfOrderUpdate(order, 'confirmed').catch(e => console.error('Confirmation alert failed:', e.message));
      await notifyAdminsOfNewOrder(order, req.account.name).then((result) => {
      if (!result.sent && result.reason) console.warn(`Order push not sent: ${result.reason}`);
      }).catch((error) => console.error('Order push failed:', error.message));
    }
    res.status(201).json({ ...order.toObject(), scratchCoupon });
  } catch (error) {
    await Promise.all(decremented.map(({ productId, units }) => Product.updateOne({ _id: productId }, { $inc: { stockUnits: units } })));
    if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
    if (error?.code === 11000) return res.status(409).json({ error: 'Order reference collision. Please try again.' });
    res.status(400).json({ error: error.message });
  }
}

const orderStatuses = z.enum(['confirmed', 'packing_assigned', 'packed', 'assigned', 'dispatched', 'delivered', 'cancelled']);

// Fills supplier rates on order lines that have none. A saved rate is never
// changed. Returns how many lines were filled.
async function fillMissingCosts(orders) {
  const missing = orders.flatMap((order) => (order.items || [])
    .filter((item) => !(item.unitCostPaise > 0) && item.product)
    .map((item) => ({ order, item, productId: String(item.product._id || item.product) })));
  if (!missing.length) return 0;
  const products = await Product.find({ _id: { $in: [...new Set(missing.map((m) => m.productId))] } })
    .select('packaging wholesalePricePaise').lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  let filled = 0;
  for (const { order, item, productId } of missing) {
    const product = byId.get(productId);
    const pack = product?.packaging?.find((p) => p.name === item.packaging);
    const rate = pack && packCostPaise(product, pack);
    if (!rate) continue;
    const result = await Order.updateOne(
      { _id: order._id },
      { $set: { 'items.$[line].unitCostPaise': rate } },
      { arrayFilters: [{ 'line._id': item._id, 'line.unitCostPaise': null }] },
    );
    if (!result.modifiedCount) continue;
    item.unitCostPaise = rate;
    filled += 1;
  }
  return filled;
}

const SUPPLIER_REPORT_LIMIT = 5000;
async function supplierReport(req, res, supplierId, includeProfit) {
  for (const key of ['from', 'to']) {
    if (req.query[key] && !/^\d{4}-\d{2}-\d{2}$/.test(String(req.query[key]))) return res.status(400).json({ error: 'Choose a valid date range' });
  }
  if (supplierId && !isObjectId(supplierId)) return res.status(400).json({ error: 'Invalid supplier ID' });
  const range = customRange(req.query.from, req.query.to);
  const orders = await Order.find({
    supplier: supplierId || { $ne: null },
    status: { $nin: ['payment_pending', 'cancelled'] },
    ...(range ? { packingAssignedAt: range } : {}),
  })
    .select('orderNo status createdAt packingAssignedAt supplier items totalPaise returnRequest.status returnRequest.refundAmountPaise')
    .populate('supplier', 'name factoryName phone')
    .sort({ packingAssignedAt: -1, _id: -1 })
    .limit(SUPPLIER_REPORT_LIMIT + 1)
    .lean();
  res.json({
    ...buildSupplierReport(orders.slice(0, SUPPLIER_REPORT_LIMIT), { includeProfit }),
    truncated: orders.length > SUPPLIER_REPORT_LIMIT,
  });
}
const reportError = (res) => (error) => {
  console.error('Supplier report failed:', error.message);
  if (!res.headersSent) res.status(500).json({ error: 'Unable to load the supplier report' });
};
app.get('/api/admin/supplier-report', auth, allow('admin'), (req, res) => supplierReport(req, res, req.query.supplierId, true).catch(reportError(res)));
// A supplier can only ever read their own orders, without revenue or profit.
app.get('/api/supplier/report', auth, allow('supplier'), (req, res) => supplierReport(req, res, req.user.sub, false).catch(reportError(res)));
app.post('/api/admin/supplier-report/fill-missing', auth, allow('admin'), async (_, res) => {
  try {
    const orders = await Order.find({
      supplier: { $ne: null },
      status: { $nin: ['payment_pending', 'cancelled'] },
      items: { $elemMatch: { unitCostPaise: null } },
    }).select('items').sort({ _id: -1 }).limit(500).lean();
    res.json({ filled: await fillMissingCosts(orders) });
  } catch (error) {
    reportError(res)(error);
  }
});

// Admin dispatches an accepted order to a Supplier / Farmhouse for packing.
app.patch('/api/orders/:id/assign-supplier', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const supplierId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid supplier ID').parse(req.body?.supplierId);
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    const supplier = await User.findOne({ _id: supplierId, role: 'supplier', accountStatus: 'active' });
    if (!supplier) return res.status(409).json({ error: 'Selected supplier is not active.' });
    const order = await Order.findOneAndUpdate(
      { _id: req.params.id, status: { $in: ['confirmed', 'packing_assigned', 'packed'] } },
      {
        $set: { supplier: supplier._id, status: 'packing_assigned', packingAssignedAt: new Date(), packingNote: note },
        $push: { statusHistory: { partner: supplier._id, status: 'packing_assigned', note: note || `Dispatched for packing to ${supplier.name}`, changedBy: req.user.sub, at: new Date() } },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .populate('retailer', 'name phone address area role state district city block')
      .populate('supplier', 'name phone address factoryName categories')
      .populate('deliveryAgent', 'name phone area address')
      .populate('items.product', 'name category imageUrl imageUrls');
    if (!order) return res.status(409).json({ error: 'Order cannot be dispatched for packing in its current stage.' });
    // Orders placed before supplier rates existed get today's rate now, and
    // keep it even if the product's rate changes later.
    await fillMissingCosts([order]).catch((err) => console.error('Supplier rate lookup failed:', err.message));
    await Promise.all([
      notifySupplierOfPackingOrder(supplier._id, order, note)
        .catch((err) => console.error('Supplier packing notification failed:', err.message)),
      notifyRetailerOfOrderUpdate(order, 'packing_assigned')
        .catch((err) => console.error('Buyer packing notification failed:', err.message)),
    ]);
    res.json(order);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Supplier marks an assigned order as packed; notifies Admin immediately so
// Admin can proceed to dispatch to a Delivery Man.
app.patch('/api/orders/:id/supplier-packed', auth, allow('supplier'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    const order = await Order.findOneAndUpdate(
      { _id: req.params.id, supplier: req.user.sub, status: 'packing_assigned' },
      {
        $set: { status: 'packed', supplierPackedAt: new Date() },
        $push: { statusHistory: { partner: req.user.sub, status: 'packed', note: note || `Packed by ${req.account.name}`, changedBy: req.user.sub, at: new Date() } },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .populate('retailer', 'name phone address area role state district city block')
      .populate('supplier', 'name phone address factoryName categories')
      .populate('deliveryAgent', 'name phone area address')
      .populate('items.product', 'name category imageUrl imageUrls');
    if (!order) return res.status(409).json({ error: 'Order not found, not assigned to you, or already marked packed.' });
    await Promise.all([
      notifyAdminsOfSupplierPacked(order, req.account.name, note)
        .catch((err) => console.error('Admin supplier-packed notification failed:', err.message)),
      notifyRetailerOfOrderUpdate(order, 'packed')
        .catch((err) => console.error('Retailer packed notification failed:', err.message)),
    ]);
    res.json(supplierOrderView(order));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.patch('/api/orders/:id/dispatch', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const deliveryAgentId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid delivery partner ID').parse(req.body?.deliveryAgentId);
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    const agent = await User.findOne({ _id: deliveryAgentId, role: 'delivery', approvalStatus: { $in: ['approved', null] }, accountStatus: { $nin: ['suspended', 'deleted'] } });
    if (!agent) return res.status(409).json({ error: 'Selected delivery partner is not approved or active.' });
    // Update the assignee and history together. Never reopen a completed order.
    const filter = { _id: req.params.id, status: { $in: ['confirmed','packing_assigned','packed','assigned','dispatched'] },
      deliveryAgent: { $ne: agent._id }, 'cashCollection.confirmed': { $ne: true } };
    if (req.body.previousAgentId !== undefined) {
      const previous = z.string().regex(/^[a-f\d]{24}$/i).nullable().parse(req.body.previousAgentId);
      filter.deliveryAgent.$eq = previous;
    }
    const order = await Order.findOneAndUpdate(filter, {
      $set: { deliveryAgent: agent._id, status: 'assigned' },
      $push: { statusHistory: { partner: agent._id, status: 'assigned', note: note || `Assigned to ${agent.name} (${agent.area || 'area not set'})`, changedBy: req.user.sub, at: new Date() } },
    }, { returnDocument: 'after', runValidators: true }).populate('retailer', 'name address area role');
    if (!order) return res.status(409).json({ error: 'Assignment unchanged or order updated. Refresh and choose another partner.' });
    await Promise.all([
      notifyDeliveryAgent(agent._id, order, order.retailer?.name, order.retailer?.address)
        .then((result) => { if (!result.sent && result.reason) console.warn(`Delivery assignment push not sent: ${result.reason}`); })
        .catch((error) => console.error('Delivery assignment notification failed:', error.message)),
      notifyRetailerOfOrderUpdate(order, 'assigned')
        .then((result) => { if (!result.sent && result.reason) console.warn(`Retailer assignment push not sent: ${result.reason}`); })
        .catch((error) => console.error('Retailer assignment notification failed:', error.message)),
    ]);
    res.json(order);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
// Payment-specific rate limits: per-user/per-IP guards against checkout
// spam, double-clicks and scripted retries.
const paymentActionLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many payment requests. Please wait a moment and try again.' } });

// Return URLs are generated server-side. Client-supplied destinations are
// accepted only when https and on a trusted storefront origin, and a
// configured CASHFREE_RETURN_URL always overrides them.
const allowedReturnHosts = new Set(['shivspecial.in', 'www.shivspecial.in', 'api.shivspecial.in', 'shivspecialnamkeen.tech', 'www.shivspecialnamkeen.tech', 'api.shivspecialnamkeen.tech']);
if (config.corsOrigin && config.corsOrigin !== '*') {
  String(config.corsOrigin).split(',').forEach((origin) => {
    try { allowedReturnHosts.add(new URL(origin.trim()).host); } catch {}
  });
}
function safeReturnUrl(clientUrl) {
  if (config.payments.returnUrl) return config.payments.returnUrl;
  if (!clientUrl || typeof clientUrl !== 'string') return undefined;
  try {
    const url = new URL(clientUrl);
    return url.protocol === 'https:' && allowedReturnHosts.has(url.host) ? url.toString() : undefined;
  } catch { return undefined; }
}

app.post('/api/payments/cashfree/session', paymentActionLimiter, auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    if (!cashfreeConfigured()) return res.status(503).json({ error: 'Cashfree credentials do not match the configured payment environment.' });
    const orderId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.body?.orderId);
    const order = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' });
    if (!order) return res.status(404).json({ error: 'Online payment order not found or already processed' });
    // Reuses a still-valid session instead of creating a new gateway order,
    // then records the attempt as a durable PaymentTransaction.
    const session = await ensurePaymentSession({
      order,
      customerId: req.user.sub,
      customerName: req.account.name,
      customerPhone: req.account.phone,
      returnUrl: safeReturnUrl(req.body?.returnUrl),
    });
    res.json({ paymentSessionId: session.paymentSessionId, orderId: order.orderNo, environment: config.cashfree.environment, reused: session.reused });
  } catch (error) {
    if (error instanceof CashfreeError) {
      if (error.kind === 'auth') {
        console.error('Cashfree session authentication rejected by provider', { environment: config.cashfree.environment, status: error.status });
        return res.status(502).json({ error: `Cashfree ${config.cashfree.environment} credentials were rejected. Check the matching App ID and Secret Key in the server environment.` });
      }
      return res.status(502).json({ error: error.message || 'Cashfree could not create a payment session' });
    }
    res.status(400).json({ error: error.message || 'Unable to create Cashfree session' });
  }
});

app.post('/api/payments/cashfree/verify', paymentActionLimiter, auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    if (!cashfreeConfigured()) return res.status(503).json({ error: 'Cashfree credentials do not match the configured payment environment.' });
    const orderId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.body?.orderId);
    // Ownership is verified before the shared confirmation service runs.
    const owned = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi' });
    if (!owned) return res.status(404).json({ error: 'Payment order not found or already processed' });
    const result = await confirmOnlinePayment({ orderId, actorId: req.user.sub, source: 'verify' });
    if (result.status === 'confirmed' || result.status === 'already_confirmed') {
      if (result.order?.status === 'cancelled') return res.status(404).json({ error: 'Payment order not found or already processed' });
      return res.json({ paid: true, order: result.order, orderNo: result.orderNo, scratchCoupon: result.scratchCoupon ?? null });
    }
    if (result.status === 'not_paid') {
      return res.status(409).json({ error: `Payment is not completed yet (${result.paymentStatus}).`, paymentStatus: result.paymentStatus });
    }
    if (result.status === 'uncertain') {
      return res.status(503).json({ error: 'Payment is still being verified (pending). Please do not pay again.', paymentStatus: 'PENDING' });
    }
    if (result.status === 'mismatch') {
      return res.status(409).json({ error: 'Payment amount or currency does not match this order.' });
    }
    // Definitive unsuccessful outcome: release the placeholder exactly once
    // so reserved stock and coupons return and the customer can reorder.
    const release = await releasePendingOrder({ order: owned, terminalStatus: result.status, source: 'verify', actorId: req.user.sub });
    return res.status(409).json({ error: release.released ? 'Payment was not completed. You can place the order again.' : 'Payment was not completed.', paymentStatus: result.paymentStatus });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to verify payment' });
  }
});

app.post('/api/payments/cashfree/cancel', paymentActionLimiter, auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    const orderId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.body?.orderId);
    await ScratchCoupon.updateOne({ retailer: req.user.sub, reservedOrder: orderId, usedAt: null }, { $set: { reservedOrder: null } });
    const pending = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' });
    if (!pending) return res.json({ ok: true });
    // Never delete a payment placeholder on an uncertain outcome: the bank
    // may already have debited the customer. Confirm if PAID, keep pending
    // when processing, release only on definitive terminal status.
    if (!cashfreeConfigured()) return res.json({ ok: false, paymentPending: true, message: 'Payment is still being verified. Please do not pay again.' });
    const result = await verifyAndReleasePending({ order: pending, source: 'cancel', actorId: req.user.sub });
    if (result.status === 'confirmed' || result.status === 'already_confirmed') {
      return res.json({ ok: true, paid: true, order: result.order });
    }
    if (['failed', 'expired', 'cancelled'].includes(result.status)) {
      return res.json({ ok: true, paymentStatus: result.status });
    }
    return res.json({ ok: false, paymentPending: true, message: `Payment is still being verified (${result.paymentStatus || 'pending'}). Please do not pay again.` });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to cancel payment' });
  }
});

app.patch('/api/orders/:id/status', auth, allow('admin', 'delivery'), approvedDelivery, async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const status = orderStatuses.parse(req.body?.status);
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    if (req.user.role === 'delivery' && !['dispatched', 'delivered'].includes(status)) return res.status(403).json({ error: 'Delivery staff can only mark orders dispatched or delivered' });
    const query = req.user.role === 'delivery'
      ? { _id: req.params.id, deliveryAgent: req.user.sub, status: { $in: ['confirmed', 'packed', 'assigned', 'dispatched'] } }
      : { _id: req.params.id };
    if (status === 'cancelled') query.status = { $ne: 'cancelled' };
    if (req.user.role === 'admin' && req.body.expectedStatus !== undefined) {
      const expected = orderStatuses.parse(req.body.expectedStatus);
      if (!(status === 'packed' && ['confirmed', 'packing_assigned'].includes(expected)) &&
          !(status === 'cancelled' && ['confirmed','packing_assigned','packed','assigned','dispatched'].includes(expected)))
        return res.status(409).json({error:'Refresh the order before changing its status'});
      query.status = expected;
    }
    if (req.user.role === 'admin' && ['assigned', 'dispatched'].includes(status)) return res.status(400).json({ error: 'Choose a delivery partner using Dispatch order.' });
    // Capture the pre-update status so cancellation refunds apply only to
    // paid orders that were never dispatched or delivered.
    const before = await Order.findById(req.params.id);
    const priorStatus = before?.status;
    const update = { $set: { status, ...(req.user.role === 'delivery' ? { deliveryAgent: req.user.sub } : {}) }, $push: { statusHistory: { status, note, changedBy: req.user.sub, at: new Date() } } };
    const order = await Order.findOneAndUpdate(query, update, { returnDocument: 'after', runValidators: true }).populate('retailer', 'name address area phone');
    if (!order) return res.status(404).json({ error: 'Order not found, already cancelled, or not assigned to this delivery user' });
    if (status === 'delivered') {
      order.deliveredAt = new Date();
      // COD cash revenue is only recorded after the delivery partner
      // explicitly confirms that the cash was actually collected. Older
      // order behaviour is preserved: delivery without a confirmation still
      // marks the order delivered, but the collection stays unconfirmed and
      // is flagged for follow-up instead of being counted as collected.
      if (order.paymentMethod === 'cod') {
        if (req.body?.cashCollected === true) {
          if (order.cashCollection?.confirmed !== true) {
            order.cashCollection = { confirmed: true, confirmedBy: req.user.sub, confirmedAt: new Date(), amountPaise: order.totalPaise };
          }
        } else if (order.cashCollection?.confirmed !== true && !order.cashCollection?.flaggedAt) {
          order.cashCollection = { confirmed: false, flaggedAt: new Date(), amountPaise: order.totalPaise, reason: 'Delivery marked without cash collection confirmation' };
        }
      }
      await order.save();
    }
    if (status === 'delivered' && order.deliveryAgent) await User.updateOne({ _id: order.deliveryAgent }, { $inc: { 'deliveryStats.ordersDelivered': 1 } });
    if (status === 'delivered' && order.paymentMethod === 'cod' && order.cashCollection?.confirmed === true) {
      // COD cash actually collected and explicitly confirmed: financial
      // ledger entry (idempotent).
      await recordFinancialEvent({
        transactionId: `fin-cod-${order._id}`,
        idempotencyKey: `cod_payment_collected:${order._id}`,
        transactionType: 'cod_payment_collected',
        orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
        paymentMethod: 'cod', amountPaise: order.totalPaise, processedBy: order.cashCollection?.confirmedBy || req.user.sub,
        occurredAt: order.cashCollection?.confirmedAt || order.deliveredAt || new Date(),
      }).catch((e) => console.error('COD ledger entry failed:', e.message));
    }
    if (status === 'delivered' && order.paymentMethod === 'cod' && order.cashCollection && order.cashCollection.confirmed === false) {
      // Delivered without an explicit cash-collection confirmation: no cash
      // revenue is recorded; flag for manual review.
      await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'cod_collection_unconfirmed', to: 'manual_review', amountPaise: order.totalPaise, source: 'delivery', actorId: req.user.sub, details: 'Order delivered without COD cash collection confirmation' }).catch(() => {});
    }
    if (status === 'cancelled') {
      await Promise.all(order.items.map((item) => Product.updateOne(
        { _id: item.product },
        { $inc: { stockUnits: item.conversionUnits * item.quantity } },
      )));
      // Restore coupon eligibility exactly once for orders that used a coupon.
      if (order.couponCode?.startsWith('SCRATCH-')) {
        await ScratchCoupon.updateOne({ code: order.couponCode, usedAt: { $ne: null } }, { $set: { usedAt: null, reservedOrder: null } }).catch(() => {});
      } else if (order.couponCode) {
        await ScratchCoupon.updateOne({ reservedOrder: order._id, usedAt: null }, { $set: { reservedOrder: null } }).catch(() => {});
      }
      // Pre-delivery cancellation of a paid online order: the refund is
      // initiated automatically to the original payment source. Unpaid COD
      // cancellations produce no financial refund.
      if (req.user.role === 'admin' && priorStatus && ['confirmed', 'packing_assigned', 'packed', 'assigned'].includes(priorStatus)) {
        try {
          const refundResult = await refundCancelledOrder({ order, actorId: req.user.sub, reason: 'Order cancelled before dispatch' });
          if (refundResult.status === 'error') console.error('Cancellation refund failed:', refundResult.reason);
        } catch (refundError) {
          console.error('Cancellation refund failed:', refundError.message);
        }
      }
    }
    const pushes = [notifyRetailerOfOrderUpdate(order, status)
      .then((result) => { if (!result.sent && result.reason) console.warn(`Retailer order-status push not sent: ${result.reason}`); })
      .catch((error) => console.error('Retailer order-status notification failed:', error.message))];
    if (req.user.role === 'delivery') {
      pushes.push(notifyAdminsOfOrderUpdate(order, status)
        .then((result) => { if (!result.sent && result.reason) console.warn(`Admin delivery-update push not sent: ${result.reason}`); })
        .catch((error) => console.error('Admin delivery-update notification failed:', error.message)));
    }
    if (status === 'delivered') pushes.push(notifyCashCollected(order).catch(e => console.error('Cash alert failed:', e.message)));
    await Promise.all(pushes);
    res.json(order);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Explicit COD cash collection confirmation. The delivery partner confirms
// that cash was actually handed over (optionally at delivery time via
// PATCH /status with cashCollected: true, or afterwards through this route).
// Records the collection amount, collector and timestamp exactly once and
// only then writes the cash revenue ledger entry.
app.patch('/api/orders/:id/cod-collection', auth, allow('admin', 'delivery'), approvedDelivery, async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const order = await Order.findOne({ _id: req.params.id, status: 'delivered', paymentMethod: 'cod' });
    if (!order) return res.status(404).json({ error: 'Delivered COD order not found' });
    if (req.user.role === 'delivery' && String(order.deliveryAgent || '') !== req.user.sub) {
      return res.status(403).json({ error: 'This order is not assigned to you' });
    }
    if (order.cashCollection?.confirmed === true) {
      return res.json({ ok: true, alreadyConfirmed: true, cashCollection: order.cashCollection });
    }
    const collectedPaise = z.number().int().positive().max(order.totalPaise).optional()
      .parse(req.body?.collectedPaise) || order.totalPaise;
    const confirmed = { confirmed: true, confirmedBy: req.user.sub, confirmedAt: new Date(), amountPaise: collectedPaise };
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, $or: [{ 'cashCollection.confirmed': { $ne: true } }, { 'cashCollection.confirmed': { $exists: false } }] },
      { $set: { cashCollection: confirmed } },
      { returnDocument: 'after' },
    );
    if (!updated) return res.json({ ok: true, alreadyConfirmed: true, cashCollection: order.cashCollection });
    // Cash revenue is recorded only after actual collection is confirmed
    // (idempotent ledger entry).
    await recordFinancialEvent({
      transactionId: `fin-cod-${order._id}`,
      idempotencyKey: `cod_payment_collected:${order._id}`,
      transactionType: 'cod_payment_collected',
      orderId: order._id, orderNumber: order.orderNo, customerId: order.retailer,
      paymentMethod: 'cod', amountPaise: collectedPaise, processedBy: req.user.sub,
      occurredAt: confirmed.confirmedAt,
    }).catch((e) => console.error('COD ledger entry failed:', e.message));
    await recordPaymentAudit({ entity: 'payment', entityRef: order.orderNo, action: 'cod_collection_confirmed', to: 'payment_success', amountPaise: collectedPaise, source: 'delivery', actorId: req.user.sub, details: 'COD cash collection explicitly confirmed' }).catch(() => {});
    notifyCashCollected(updated).catch(e => console.error('COD collection alert failed:', e.message));
    res.json({ ok: true, cashCollection: updated.cashCollection });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
// ---------------------------------------------------------------------------
// Returns and refunds. Customers only supply a return reason; the refund
// method is always derived on the backend from the original verified payment
// (verified online payment -> original-source Cashfree refund, COD -> cash).
// Legacy refundMethod/upiId fields from older installed app versions are
// accepted but ignored.
// ---------------------------------------------------------------------------
const returnRequestSchema = z.object({ reason: z.string().trim().max(500).nullish().transform(v => v ?? '') });

app.post('/api/orders/:id/return', auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    const b = returnRequestSchema.parse(req.body ?? {});
    const order = await Order.findOne({ _id: req.params.id, retailer: req.user.sub, status: 'delivered' });
    if (!order) return res.status(404).json({ error: 'Delivered order not found' });
    if ((order.items || []).some((item) => item && item.nonRefundable === true)) return res.status(403).json({ error: 'This order contains non-refundable items and cannot be returned' });
    const delivered = order.deliveredAt || order.updatedAt;
    if (Date.now() - new Date(delivered).getTime() > 7 * 24 * 60 * 60 * 1000) return res.status(410).json({ error: 'Return window has expired' });
    if (order.returnRequest?.status && order.returnRequest.status !== 'none') return res.status(409).json({ error: 'Return request already exists' });
    const refundMethod = await detectRefundMethod(order);
    const refundAmountPaise = eligibleRefundPaise(order);
    order.returnRequest = {
      status: 'requested', requestedAt: new Date(), reason: b.reason,
      refundMethod, refundAmountPaise,
      events: [{ status: 'requested', note: b.reason, by: req.user.sub, at: new Date() }],
    };
    await order.save();
    notifyAdminsOfReturnUpdate(order, 'New return request needs review')
      .catch((e) => console.error('Return request notification failed:', e.message));
    notifyCustomerOfReturnUpdate(order, {
      title: 'Return requested',
      body: `Your return request for order #${order.orderNo} has been submitted.`,
      type: 'return_requested', dedupeKey: `return_requested:${order._id}`,
    }).catch((e) => console.error('Return request customer notification failed:', e.message));
    res.status(201).json(order);
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.patch('/api/orders/:id/return/review', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  const decision = z.enum(['accepted', 'rejected']).safeParse(req.body?.status);
  if (!decision.success) return res.status(400).json({ error: 'status must be accepted or rejected' });
  const note = String(req.body?.note || '').slice(0, 300);
  const o = await Order.findOneAndUpdate(
    { _id: req.params.id, 'returnRequest.status': 'requested' },
    { $set: { 'returnRequest.status': decision.data, 'returnRequest.adminNote': note }, $push: { 'returnRequest.events': { status: decision.data, note, by: req.user.sub, at: new Date() } } },
    { returnDocument: 'after' },
  );
  if (!o) return res.status(404).json({ error: 'Pending return request not found' });
  notifyCustomerOfReturnUpdate(o, {
    title: decision.data === 'accepted' ? 'Return approved' : 'Return rejected',
    body: decision.data === 'accepted'
      ? `Your return request for order #${o.orderNo} has been approved.`
      : `Your return request for order #${o.orderNo} was rejected.${note ? ` Note: ${note}` : ''}`,
    type: `return_${decision.data}`, dedupeKey: `return_${decision.data}:${o._id}`,
  }).catch((e) => console.error('Return review customer notification failed:', e.message));
  res.json(o);
});

app.patch('/api/orders/:id/return/assign', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  const id = z.string().regex(/^[a-f\d]{24}$/i).safeParse(req.body?.deliveryAgentId);
  if (!id.success) return res.status(400).json({ error: 'Invalid delivery partner ID' });
  const agent = await User.findOne({ _id: id.data, role: 'delivery', approvalStatus: 'approved', accountStatus: 'active' });
  if (!agent) return res.status(409).json({ error: 'Selected delivery partner is not approved or active' });
  const o = await Order.findOneAndUpdate(
    { _id: req.params.id, 'returnRequest.status': 'accepted' },
    { $set: { 'returnRequest.pickupAgent': agent._id }, $push: { 'returnRequest.events': { partner: agent._id, status: 'pickup_assigned', note: `Pickup assigned to ${agent.name}`, by: req.user.sub, at: new Date() } } },
    { returnDocument: 'after' },
  ).populate('retailer', 'name phone address area role state district city block');
  if (!o) return res.status(409).json({ error: 'Return must be accepted before pickup assignment' });
  notifyPickupAgentOfReturn(agent._id, o, o.retailer?.name, o.retailer?.address)
    .then((result) => { if (!result.sent && result.reason) console.warn(`Return pickup push not sent: ${result.reason}`); })
    .catch((e) => console.error('Return assignment notification failed:', e.message));
  notifyCustomerOfReturnUpdate(o, {
    title: 'Pickup assigned',
    body: `A delivery partner will pick up your return for order #${o.orderNo}.`,
    type: 'pickup_assigned', dedupeKey: `pickup_assigned:${o._id}:${agent._id}:${o.returnRequest.events.length}`,
  }).catch((e) => console.error('Pickup assignment customer notification failed:', e.message));
  res.json(o);
});

app.patch('/api/orders/:id/return/status', auth, allow('admin', 'delivery'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  const action = z.enum(['picked_up', 'received', 'paid']).safeParse(req.body?.status);
  if (!action.success) return res.status(400).json({ error: 'Invalid return status' });
  const query = { _id: req.params.id };
  if (req.user.role === 'delivery') {
    query['returnRequest.pickupAgent'] = req.user.sub;
    if (action.data !== 'picked_up') return res.status(403).json({ error: 'Delivery staff can only mark the return as picked up. Only admin can mark it received.' });
  }
  const o = await Order.findOne(query);
  if (!o) return res.status(404).json({ error: 'Return order not found' });
  const allowed = { picked_up: ['accepted'], received: ['picked_up'], paid: ['received', 'refund_pending'] }[action.data];
  if (!allowed.includes(o.returnRequest?.status)) return res.status(409).json({ error: 'Return steps must be completed in sequence' });
  const refundMethod = await detectRefundMethod(o);

  if (action.data === 'picked_up') {
    o.returnRequest.status = 'picked_up';
    o.returnRequest.pickupAt = new Date();
    o.returnRequest.events.push({ status: 'picked_up', note: 'Product picked up by delivery partner', by: req.user.sub, at: new Date() });
    await o.save();
    notifyAdminsOfReturnUpdate(o, 'Return picked up, waiting to be marked received').catch((e) => console.error('Return pickup notification failed:', e.message));
    notifyCustomerOfReturnUpdate(o, {
      title: 'Product picked up', body: `Your return for order #${o.orderNo} has been picked up.`,
      type: 'return_picked_up', dedupeKey: `return_picked_up:${o._id}`,
    }).catch(() => {});
    return res.json(o);
  }

  if (action.data === 'received') {
    // Only authorised admins confirm product receipt; the refund method is
    // re-derived from the verified payment, never from client input.
    o.returnRequest.status = 'received';
    o.returnRequest.receivedAt = new Date();
    o.returnRequest.refundMethod = refundMethod;
    o.returnRequest.refundAmountPaise = eligibleRefundPaise(o);
    o.returnRequest.events.push({ status: 'received', note: 'Product received and verified by admin', by: req.user.sub, at: new Date() });
    await o.save();
    notifyCustomerOfReturnUpdate(o, {
      title: 'Product received', body: `We have received your returned product for order #${o.orderNo}.`,
      type: 'return_received', dedupeKey: `return_received:${o._id}`,
    }).catch((e) => console.error('Return received customer notification failed:', e.message));
    if (refundMethod === 'online') {
      if (!cashfreeConfigured()) return res.status(503).json({ error: 'Cashfree refund credentials do not match the configured environment; refund remains pending', order: o });
      const result = await initiateOnlineRefundForReturn({ order: o, actorId: req.user.sub, reason: 'Return received' });
      if (result.status === 'error') return res.status(502).json({ error: result.reason || 'Cashfree refund request failed; item is received and refund must be reconciled', order: o });
      return res.json(result.order || o);
    }
    if (refundMethod === 'manual_review') {
      // Online payment whose verification record is missing: never converted
      // to a cash refund. Reconciliation may verify it at the gateway later;
      // until then the refund stays blocked behind manual financial review.
      o.returnRequest.events.push({ status: 'manual_review', note: 'Payment verification missing; manual financial review required before refund', by: req.user.sub, at: new Date() });
      await o.save();
      notifyAdminsOfRefundEvent(o, {
        title: 'Refund requires financial review',
        body: `Order ${o.orderNo} was paid online but no verified payment record was found. The refund is held for manual review.`,
        type: 'refund_attention', amountPaise: o.returnRequest.refundAmountPaise,
        dedupeKey: `refund_manual_review:${o._id}`,
      }).catch((e) => console.error('Manual-review admin notification failed:', e.message));
      notifyCustomerOfReturnUpdate(o, {
        title: 'Refund under review',
        body: 'Your refund is under review. Our team will update you shortly.',
        type: 'refund_pending', amountPaise: o.returnRequest.refundAmountPaise,
        dedupeKey: `refund_manual_review:${o._id}`,
      }).catch((e) => console.error('Manual-review customer notification failed:', e.message));
      return res.json(o);
    }
    notifyAdminsOfRefundEvent(o, {
      title: 'Cash refund pending', body: `Product received. Cash refund of ₹${(o.returnRequest.refundAmountPaise / 100).toFixed(2)} is pending.`,
      type: 'cash_refund_pending', amountPaise: o.returnRequest.refundAmountPaise,
      dedupeKey: `cash_refund_pending:${o._id}`,
    }).catch((e) => console.error('Cash refund pending admin notification failed:', e.message));
    return res.json(o);
  }

  // action === 'paid': legacy cash-refund confirmation from older admin apps.
  // Same guarded path as the dedicated cash-confirm endpoint below.
  if (refundMethod === 'online' || isOnlineRefund(o.returnRequest.refundMethod)) {
    return res.status(409).json({ error: 'Online refunds are issued by the payment gateway after item receipt' });
  }
  if (refundMethod === 'manual_review') {
    return res.status(409).json({ error: 'Payment verification is missing for this online order; the refund requires manual financial review and cannot be confirmed as cash' });
  }
  const result = await confirmCashRefund({ order: o, adminId: req.user.sub, note: String(req.body?.note || '').slice(0, 300) });
  if (result.status !== 'success') return res.status(409).json({ error: result.reason });
  res.json(result.order);
});

// Dedicated cash-refund confirmation. Requires an explicit confirmation; the
// server records the administrator, amount, timestamp, optional note and a
// unique refund reference, and duplicate confirmations are impossible.
app.post('/api/orders/:id/return/cash-confirm', auth, allow('admin'), async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
  try {
    const confirmed = z.boolean().safeParse(req.body?.confirmed);
    if (!confirmed.success || confirmed.data !== true) return res.status(400).json({ error: 'Cash refund confirmation is required' });
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    const o = await Order.findOne({ _id: req.params.id });
    if (!o) return res.status(404).json({ error: 'Return order not found' });
    if (!['received', 'refund_pending'].includes(o.returnRequest?.status)) return res.status(409).json({ error: 'Product must be received before a cash refund can be confirmed' });
    const refundMethod = await detectRefundMethod(o);
    if (refundMethod === 'online') return res.status(409).json({ error: 'This order was paid online; the refund is issued to the original payment source automatically' });
    if (refundMethod === 'manual_review') return res.status(409).json({ error: 'Payment verification is missing for this online order; the refund requires manual financial review and cannot be confirmed as cash' });
    const result = await confirmCashRefund({ order: o, adminId: req.user.sub, note });
    if (result.code === 'COD_COLLECTION_UNVERIFIED') {
      return res.status(409).json({ error: result.reason, code: result.code, totalPaise: o.totalPaise });
    }
    if (result.status !== 'success') return res.status(409).json({ error: result.reason });
    res.json(result.order);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/admin/reports/routes', auth, allow('admin'), async (_, res) => {
  const rows = await Order.aggregate([{ $match: { status: { $ne: 'payment_pending' } } }, { $lookup: { from: 'users', localField: 'retailer', foreignField: '_id', as: 'retailer' } }, { $unwind: { path: '$retailer', preserveNullAndEmptyArrays: true } }, { $group: { _id: { area: { $ifNull: ['$retailer.area', 'Unknown'] }, status: '$status' }, orders: { $sum: 1 }, valuePaise: { $sum: '$totalPaise' } } }, { $sort: { '_id.area': 1, '_id.status': 1 } }]);
  res.json({ routes: rows.map((r) => ({ area: r._id.area, status: r._id.status, orders: r.orders, valuePaise: r.valuePaise })) });
});

// ---------------------------------------------------------------------------
// Authorized financial report exports (CSV / Excel / PDF). Every export is
// logged and cells are sanitised against spreadsheet formula injection.
// ---------------------------------------------------------------------------
const EXPORT_HEADERS = Object.freeze([
  { label: 'Refund reference', value: (r) => r.refundReference || '—' },
  { label: 'Order number', value: (r) => r.orderNumber },
  { label: 'Customer name', value: (r) => r.customerName },
  { label: 'Customer mobile', value: (r) => r.customerPhoneMasked },
  { label: 'Order amount', value: (r) => inrPaise(r.originalOrderAmountPaise) },
  { label: 'Refund amount', value: (r) => inrPaise(r.refundAmountPaise) },
  { label: 'Payment method', value: (r) => r.originalPaymentMethod },
  { label: 'Refund method', value: (r) => r.refundMethod === 'online' ? 'Online (original source)' : 'Cash' },
  { label: 'Return reason', value: (r) => r.returnReason },
  { label: 'Requested at', value: (r) => r.returnRequestedAt ? new Date(r.returnRequestedAt).toISOString() : '' },
  { label: 'Received at', value: (r) => r.productReceivedAt ? new Date(r.productReceivedAt).toISOString() : '' },
  { label: 'Initiated at', value: (r) => r.refundInitiatedAt ? new Date(r.refundInitiatedAt).toISOString() : '' },
  { label: 'Completed at', value: (r) => r.refundCompletedAt ? new Date(r.refundCompletedAt).toISOString() : '' },
  { label: 'Status', value: (r) => r.status },
  { label: 'Processed by', value: (r) => r.processedByAdmin?.name || '—' },
]);

app.get('/api/admin/reports/export', auth, allow('admin'), async (req, res) => {
  try {
    const format = z.enum(['csv', 'xls', 'pdf']).parse(`${req.query.format || 'csv'}`.toLowerCase());
    const type = z.enum(['refunds', 'collections', 'net-collection', 'pending-refunds', 'completed-refunds']).parse(`${req.query.type || 'refunds'}`.toLowerCase());
    const range = presetRange(req.query.range) || customRange(req.query.from, req.query.to);
    let rows = [];
    let headers = EXPORT_HEADERS;
    let summaryLines = [];
    if (type === 'refunds' || type === 'pending-refunds' || type === 'completed-refunds') {
      const filter = { 'returnRequest.status': { $ne: 'none' }, status: { $ne: 'payment_pending' } };
      if (type === 'pending-refunds') filter['returnRequest.status'] = { $in: ['requested', 'accepted', 'picked_up', 'received', 'refund_pending'] };
      if (type === 'completed-refunds') filter['returnRequest.status'] = { $in: ['refunded', 'paid'] };
      if (range) filter['returnRequest.requestedAt'] = range;
      const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(5000)
        .populate('retailer', 'name phone')
        .populate('returnRequest.processedBy', 'name').lean();
      rows = orders.map(refundRecordPublic);
    } else {
      const summary = await financeSummary({ range });
      headers = [
        { label: 'Metric', value: (r) => r.label },
        { label: 'Value', value: (r) => r.value },
      ];
      rows = [
        { label: 'Online collected', value: inrPaise(summary.onlineCollectedPaise) },
        { label: 'COD collected (cash)', value: inrPaise(summary.cashCollectedPaise) },
        { label: 'Total collected', value: inrPaise(summary.totalCollectedPaise) },
        { label: 'Successful online refunds', value: inrPaise(summary.successfulOnlineRefundPaise) },
        { label: 'Completed cash refunds', value: inrPaise(summary.completedCashRefundPaise) },
        { label: 'Total completed refunds', value: inrPaise(summary.totalCompletedRefundsPaise) },
        { label: 'Pending refund liability', value: inrPaise(summary.pendingRefundPaise) },
        { label: 'COD outstanding', value: inrPaise(summary.codOutstandingPaise) },
        { label: 'Net collected revenue', value: inrPaise(summary.netCollectedPaise) },
      ];
      summaryLines = rows.map((r) => ({ label: r.label, value: r.value }));
    }
    const generatedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    const stamp = new Date().toISOString().slice(0, 10);
    await recordPaymentAudit({
      entity: 'refund', entityRef: `export:${type}`, action: 'report_export',
      source: 'admin', actorId: req.user.sub,
      details: `type ${type}, format ${format}, rows ${rows.length}${range ? ', range-filtered' : ''}`,
    }).catch(() => {});
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="shiv-special-${type}-${stamp}.csv"`);
      return res.send(toCsv(rows, headers));
    }
    if (format === 'xls') {
      res.setHeader('Content-Type', 'application/vnd.ms-excel');
      res.setHeader('Content-Disposition', `attachment; filename="shiv-special-${type}-${stamp}.xls"`);
      return res.send(toExcelXml(rows, headers, type));
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="shiv-special-${type}-${stamp}.pdf"`);
    res.send(toPdfSummary({
      title: type === 'refunds' ? 'Refund Report' : type === 'net-collection' ? 'Net Collection Report' : 'Collection Report',
      subtitle: 'Financial summary — Asia/Kolkata business reporting',
      generatedAt,
      lines: summaryLines.length ? summaryLines : rows.slice(0, 30).map((r) => ({ label: `${r.orderNumber} · ${r.customerName} · ${r.status}`, value: inrPaise(r.refundAmountPaise) })),
    }));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.use((error, _, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.name === 'CastError') return res.status(400).json({ error: 'Invalid identifier format' });
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON request body' });
  const status = Number(error?.statusCode || error?.status) || 500;
  if (status >= 500) {
    console.error('Unhandled server error:', error?.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
  res.status(status).json({ error: error.message || 'Invalid request' });
});
app.use((_, res) => res.status(404).json({ error: 'Route not found' }));
