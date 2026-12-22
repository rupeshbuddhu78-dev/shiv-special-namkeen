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
import { User, Product, Order, OtpChallenge, Coupon, AppSetting, ScratchCoupon } from './models.js';
import { auth, allow, hash, compare, token } from './auth.js';
import { config } from './config.js';
import { cashfreeBaseUrl as cashfreeUrlForEnvironment, cashfreeCredentialsPresent } from './cashfree-config.js';
import { notifyAdminsOfNewOrder, notifyAdminsOfOrderUpdate, notifyAdminsOfReturnUpdate, notifyDeliveryAgent, notifyPickupAgentOfReturn, notifyRetailerOfOrderUpdate, registerDevice, unregisterDevice } from './notifications.js';
import { createOrderNumber } from './order-number.js';
import { qualifyingScratchReward, scratchOfferForPayment } from './scratch-offers.js';
import { createOtpSendHandler } from './otp-send-handler.js';
import { createTwoFactorSmsSender } from './twofactor-sms.js';
import { parsePagination, pageFromRows, withCursorFilter } from './pagination.js';

export const app = express();
export const SAMASTIPUR_SERVICE_AREAS = Object.freeze([
  'Samastipur', 'Kalyanpur', 'Warisnagar', 'Khanpur', 'Pusa', 'Tajpur', 'Morwa', 'Patori', 'Mohiuddinagar', 'Vidyapatinagar',
  'Dalsinghsarai', 'Ujiarpur', 'Bibhutipur', 'Rosera', 'Singhia', 'Shivajinagar', 'Hasanpur', 'Bithan', 'Sarairanjan', 'Musri Gharari',
]);
export const SERVICE_AREAS = SAMASTIPUR_SERVICE_AREAS;
const serviceAreaSchema = z.string().trim().min(1).max(100);
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      // The storefront is also served from www.shivspecialnamkeen.tech while the
      // API lives on api.shivspecialnamkeen.tech, so the API origin must be
      // allowed here or every fetch from the website is blocked by the browser.
      connectSrc: ["'self'", 'https://*.cashfree.com', 'https://api.shivspecialnamkeen.tech'],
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
app.use(cors({ origin: config.corsOrigin === '*' ? true : config.corsOrigin }));
app.use(express.json({ limit: '8mb' }));
app.use(rateLimit({ windowMs: 60_000, limit: 120 }));

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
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

app.get('/delete-account', (_, res) => res.sendFile(path.join(webRoot, 'account-deletion.html')));
app.get('/', (_, res) => res.sendFile(path.join(webRoot, 'index.html')));
const cashfreeConfigured = () => cashfreeCredentialsPresent(config.cashfree.environment, config.cashfree.appId, config.cashfree.secretKey);
const cashfreeBaseUrl = cashfreeUrlForEnvironment(config.cashfree.environment);
app.get('/health', (_, res) => res.json({ ok: true, name: 'Shiv Special API', version: '1.2.0', imageStorage: cloudinaryConfigured() ? 'cloudinary' : 'not-configured', cashfree: cashfreeConfigured() ? `${config.cashfree.environment}-configured` : 'not-configured', otp: twoFactorConfigured() ? '2factor-configured' : 'not-configured' }));
app.get('/api/payments/config', auth, allow('retailer', 'customer'), (_, res) => res.json({ enabled: cashfreeConfigured(), environment: config.cashfree.environment }));

const profile = (user) => ({
  id: user._id.toString(),
  name: user.name || '',
  phone: user.phone || '',
  address: user.address || '',
  avatarUrl: user.avatarUrl || '',
  role: user.role,
  area: user.area || '',
  state: user.state || '', district: user.district || '', block: user.block || '',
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
export const phoneSchema = z.string().transform(normalizePhone)
  .refine((value) => /^\+?[1-9]\d{7,14}$/.test(value), 'phone must be a valid international number');
const locationSchema = z.object({ latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180) });
const registrationSchema = z.object({
  name: z.string().trim().min(2), phone: phoneSchema, phoneVerificationToken: z.string().min(32), address: z.string().max(1000).optional(),
  password: z.string().min(6), avatarUrl: cloudinaryUrl.or(z.literal('')).optional(), area: serviceAreaSchema.optional(), state: z.string().trim().min(2).max(80).optional(), district: z.string().trim().min(2).max(100).optional(), block: z.string().trim().min(2).max(100).optional(),
  latitude: z.number().finite().min(-90).max(90).optional(), longitude: z.number().finite().min(-90).max(90).optional(),
  location: locationSchema.optional(), role: z.enum(['retailer', 'customer', 'delivery']).default('retailer'),
}).superRefine((value, ctx) => {
  if ((value.latitude === undefined) !== (value.longitude === undefined) && !value.location) ctx.addIssue({ code: 'custom', message: 'latitude and longitude must be provided together', path: ['location'] });
  if (['retailer', 'delivery'].includes(value.role)) {
    for (const field of ['area', 'state', 'district', 'block']) if (!value[field]) ctx.addIssue({ code: 'custom', message: `${field} is required for seller and delivery accounts`, path: [field] });
  }
});
export const profileUpdateSchema = z.object({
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

app.post('/api/auth/register', async (req, res) => {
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
    const user = await User.create({ ...body, ...location, passwordHash: await hash(body.password), approvalStatus: ['retailer', 'delivery'].includes(body.role) ? 'pending' : 'approved', locationUpdatedAt: location.latitude !== undefined ? new Date() : undefined });
    res.status(201).json({ token: token(user), user: profile(user) });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Phone number is already in use' });
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { phone, password } = req.body || {};
  if (typeof phone !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'phone and password are required' });
  let normalizedPhone;
  try { normalizedPhone = phoneSchema.parse(phone); } catch { return res.status(400).json({ error: 'phone must be a valid international number' }); }
  const user = await User.findOne({ phone: normalizedPhone });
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
  await User.updateOne({ _id: req.user.sub }, { $inc: { sessionVersion: 1 } });
  res.json({ ok: true });
});
app.put('/api/notifications/token', auth, allow('admin', 'retailer', 'customer', 'delivery'), async (req, res) => {
  try {
    const deviceToken = z.string().trim().min(20).max(8192).parse(req.body?.token);
    await registerDevice(req.user.sub, deviceToken);
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.delete('/api/notifications/token', auth, allow('admin', 'retailer', 'customer', 'delivery'), async (req, res) => {
  try {
    const deviceToken = z.string().trim().min(20).max(8192).parse(req.body?.token);
    await unregisterDevice(req.user.sub, deviceToken);
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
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
const DEFAULT_SUPPORT_PHONE = '9835638346';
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
    const body = adminAccountUpdateSchema.parse(req.body);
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
app.post('/api/uploads/image', auth, allow('admin', 'retailer'), (req, res) => {
  upload.single('image')(req, res, (error) => {
    if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Image must be 5MB or smaller' : error.message || 'Upload exactly one JPG, JPEG, PNG, or WebP image', code: error.code || 'UPLOAD_INVALID' });
    if (!req.file) return res.status(400).json({ error: 'A JPG, JPEG, PNG, or WebP image is required' });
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
  enabled: z.boolean().optional(),
  onlineScratchOffer: scratchOfferInput.default({ enabled: false, minQuantity: 0, minSpendPaise: 0, rewardPaise: 0 }),
  codScratchOffer: scratchOfferInput.default({ enabled: false, minQuantity: 0, minSpendPaise: 0, rewardPaise: 0 }),
});
const productSchema = z.object({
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

app.get('/api/products/public', async (_, res) => {
  // Guests and the public storefront only see the customer catalogue.
  // Seller / retailer catalogue products appear after a retailer signs in.
  const products = await Product.find({ active: true, audience: { $in: ['customer', 'both'] } }).select('-stockUnits -wholesalePricePaise').sort({ name: 1 }).lean();
  res.json(products);
});

app.get('/api/products', auth, allow('admin', 'retailer', 'customer'), async (req, res) => {
  const pagination = parsePagination(req, 'product');
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const filter = { active: true };
  const audience = `${req.query.audience || ''}`.trim();
  const search = `${req.query.search || ''}`.trim();
  const minPrice = Number.parseInt(`${req.query.minPricePaise || ''}`, 10);
  const maxPrice = Number.parseInt(`${req.query.maxPricePaise || ''}`, 10);
  if (req.user.role === 'retailer') filter.$or = [{ audience: 'retailer' }, { audience: 'both' }, { audience: { $exists: false } }];
  else if (req.user.role === 'customer') filter.audience = { $in: ['customer', 'both'] };
  else if (['customer', 'retailer'].includes(audience)) filter.audience = { $in: [audience, 'both'] };
  if (search) filter.$and = [{ $or: [{ name: { $regex: search, $options: 'i' } }, { category: { $regex: search, $options: 'i' } }] }];
  if (Number.isInteger(minPrice) || Number.isInteger(maxPrice)) {
    filter.mrpPaise = {};
    if (Number.isInteger(minPrice)) filter.mrpPaise.$gte = minPrice;
    if (Number.isInteger(maxPrice)) filter.mrpPaise.$lte = maxPrice;
  }
  const query = Product.find(pagination ? withCursorFilter(filter, pagination) : filter);
  if (['retailer', 'customer'].includes(req.user.role)) query.select('-stockUnits -wholesalePricePaise');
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
    const product = await Product.create(productSchema.parse(req.body));
    res.status(201).json(product);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.patch('/api/products/:id', auth, allow('admin'), async (req, res) => {
  try {
    const body = productSchema.partial().strict().parse(req.body);
    const before = await Product.findOne({ _id: req.params.id, active: true }).lean();
    if (!before) return res.status(404).json({ error: 'Product not found' });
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
app.patch('/api/admin/scratch-coupons/:id', auth, allow('admin'), async (req, res) => { try { const body = z.object({ discountPaise: z.number().int().positive(), minOrderPaise: z.number().int().nonnegative() }).partial().parse(req.body); const coupon = await ScratchCoupon.findByIdAndUpdate(req.params.id, body, { returnDocument: 'after', runValidators: true }).populate('retailer', 'name phone').populate('sourceOrder', 'orderNo'); if (!coupon) return res.status(404).json({ error: 'Scratch coupon not found' }); res.json(scratchAdminPublic(coupon.toObject())); } catch (e) { res.status(400).json({ error: e.message }); } });
app.delete('/api/admin/scratch-coupons/:id', auth, allow('admin'), async (req, res) => { const coupon = await ScratchCoupon.findByIdAndDelete(req.params.id); if (!coupon) return res.status(404).json({ error: 'Scratch coupon not found' }); res.json({ ok: true }); });
app.post('/api/admin/coupons', auth, allow('admin'), async (req, res) => { try { const body = couponInput.parse(req.body); const coupon = await Coupon.create({ ...body, code: body.code.toUpperCase() }); res.status(201).json(couponPublic(coupon.toObject())); } catch (error) { res.status(400).json({ error: error.message }); } });
app.patch('/api/admin/coupons/:id', auth, allow('admin'), async (req, res) => { try { const body = couponFields.partial().parse(req.body); if (body.code) body.code = body.code.toUpperCase(); if (body.startsAt && body.endsAt && body.endsAt <= body.startsAt) return res.status(400).json({ error: 'End date must be after start date' }); const coupon = await Coupon.findByIdAndUpdate(req.params.id, body, { returnDocument: 'after', runValidators: true }); if (!coupon) return res.status(404).json({ error: 'Coupon not found' }); res.json(couponPublic(coupon.toObject())); } catch (error) { res.status(400).json({ error: error.message }); } });
app.delete('/api/admin/coupons/:id', auth, allow('admin'), async (req, res) => { const coupon = await Coupon.findByIdAndDelete(req.params.id); if (!coupon) return res.status(404).json({ error: 'Coupon not found' }); res.json({ ok: true }); });

app.get('/api/dashboard-summary', auth, allow('retailer', 'customer'), async (req, res) => {
  const audienceFilter = req.user.role === 'customer' ? { active: true, audience: { $in: ['customer', 'both'] } } : { active: true, $or: [{ audience: 'retailer' }, { audience: 'both' }, { audience: { $exists: false } }] };
  const [productCount, stock, orderCount] = await Promise.all([
    Product.countDocuments(audienceFilter),
    Product.aggregate([{ $match: audienceFilter }, { $group: { _id: null, stockUnits: { $sum: { $ifNull: ['$stockUnits', 0] } } } }]),
    Order.countDocuments({ retailer: req.user.sub, status: { $ne: 'payment_pending' } }),
  ]);
  res.json({ productCount, stockUnits: stock[0]?.stockUnits || 0, orderCount });
});

app.get('/api/admin/dashboard-summary', auth, allow('admin'), async (_, res) => {
  const [productCount, stock, orderCount] = await Promise.all([
    Product.countDocuments({ active: true }),
    Product.aggregate([{ $match: { active: true } }, { $group: { _id: null, stockUnits: { $sum: { $ifNull: ['$stockUnits', 0] } } } }]),
    Order.countDocuments({ status: { $ne: 'payment_pending' } }),
  ]);
  res.json({ productCount, stockUnits: stock[0]?.stockUnits || 0, orderCount });
});

app.get('/api/admin/finance-summary', auth, allow('admin'), async (_, res) => {
  const rows = await Order.aggregate([
    { $match: { status: { $ne: 'payment_pending' } } },
    { $group: {
      _id: null,
      deliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
      deliveredPaise: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, { $ifNull: ['$totalPaise', 0] }, 0] } },
      deliveredPieces: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, { $reduce: { input: { $ifNull: ['$items', []] }, initialValue: 0, in: { $add: ['$$value', { $multiply: [{ $ifNull: ['$$this.quantity', 0] }, { $ifNull: ['$$this.conversionUnits', 1] }] }] } } }, 0] } },
      cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
      cancelledPaise: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, { $ifNull: ['$totalPaise', 0] }, 0] } },
      pendingCount: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'cancelled']] }, 0, 1] } },
      pendingPaise: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'cancelled']] }, 0, { $ifNull: ['$totalPaise', 0] }] } },
    } },
  ]);
  res.json(rows[0] || { deliveredCount: 0, deliveredPaise: 0, deliveredPieces: 0, cancelledCount: 0, cancelledPaise: 0, pendingCount: 0, pendingPaise: 0 });
});

app.get('/api/orders', auth, approvedDelivery, async (req, res) => {
  const pagination = parsePagination(req);
  if (pagination?.error) return res.status(400).json({ error: pagination.error });
  const scope = `${req.query.scope || ''}`.trim().toLowerCase();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(`${req.query.date || ''}`.trim()) ? `${req.query.date}`.trim() : '';
  let query;
  if (['retailer', 'customer'].includes(req.user.role)) {
    query = { retailer: req.user.sub };
  } else if (req.user.role === 'delivery') {
    query = scope === 'returns'
      ? { 'returnRequest.pickupAgent': req.user.sub, 'returnRequest.status': { $in: ['accepted', 'picked_up'] } }
      : { $or: [{ deliveryAgent: req.user.sub, status: { $in: ['confirmed', 'packed', 'assigned', 'dispatched', 'delivered'] } }, { 'returnRequest.pickupAgent': req.user.sub, 'returnRequest.status': { $in: ['accepted', 'picked_up'] } }] };
  } else if (scope === 'returns') {
    // Admin returns section: every order with an active return request (these are delivered orders).
    query = { 'returnRequest.status': { $ne: 'none' }, status: { $ne: 'payment_pending' } };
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
  const search = `${req.query.search || ''}`.trim();
  if (search && req.user.role === 'admin') {
    query.$or = [{ orderNo: { $regex: search, $options: 'i' } }, { 'items.name': { $regex: search, $options: 'i' } }];
  }
  const filter = pagination ? withCursorFilter(query, pagination) : query;
  const ordersQuery = Order.find(filter)
    .populate('retailer', 'name phone address area')
    .populate('deliveryAgent', 'name phone area address')
    .populate('items.product', 'name imageUrl imageUrls');
  if (!pagination) return res.json(await ordersQuery.sort({ createdAt: -1 }).lean());
  const rows = await ordersQuery.sort({ createdAt: -1, _id: -1 }).limit(pagination.limit + 1).lean();
  res.json(pageFromRows(rows, pagination));
});

app.get('/api/orders/summary', auth, approvedDelivery, async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(`${req.query.date || ''}`.trim()) ? `${req.query.date}`.trim() : '';
  const dateFilter = date && req.user.role === 'admin'
    ? { createdAt: { $gte: new Date(`${date}T00:00:00+05:30`), $lte: new Date(`${date}T23:59:59.999+05:30`) } }
    : {};
  const filter = ['retailer', 'customer'].includes(req.user.role)
    ? { retailer: req.user.sub, ...dateFilter }
    : req.user.role === 'delivery'
      ? { $or: [{ deliveryAgent: req.user.sub, status: { $in: ['confirmed', 'packed', 'assigned', 'dispatched', 'delivered'] } }, { 'returnRequest.pickupAgent': req.user.sub, 'returnRequest.status': { $in: ['accepted', 'picked_up'] } }], ...dateFilter }
      : { status: { $ne: 'payment_pending' }, ...dateFilter };
  const rows = await Order.aggregate([
    { $match: filter },
    { $group: { _id: null, totalCount: { $sum: 1 }, activeCount: { $sum: { $cond: [{ $in: ['$status', ['pending', 'confirmed', 'packed', 'assigned']] }, 1, 0] } }, dispatchedCount: { $sum: { $cond: [{ $eq: ['$status', 'dispatched'] }, 1, 0] } }, deliveredCount: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } }, cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } }, returnsCount: { $sum: { $cond: [{ $ne: [{ $ifNull: ['$returnRequest.status', 'none'] }, 'none'] }, 1, 0] } } } },
  ]);
  res.json(rows[0] || { totalCount: 0, activeCount: 0, dispatchedCount: 0, deliveredCount: 0, cancelledCount: 0, returnsCount: 0 });
});

const orderRequestSchema = z.object({
  items: z.array(z.object({
    productId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid product ID'),
    packaging: z.string().trim().min(1),
    quantity: z.number().int().positive().max(1000),
  })).min(1).max(100),
  paymentMethod: z.enum(['cod', 'upi']).default('cod'),
  couponCode: z.string().trim().max(40).optional(),
});
async function createScratchCouponForOrder(order) {
  const productRewardPaise = qualifyingScratchReward(order.items);
  const legacyRule = productRewardPaise > 0 ? null : await AppSetting.findOne({ key: 'scratch_coupon_rule', enabled: true }).lean();
  const rewardPaise = productRewardPaise || (legacyRule && order.totalPaise >= legacyRule.minOrderPaise ? legacyRule.discountPaise : 0);
  if (!rewardPaise) return null;
  const code = `SCRATCH-${order.orderNo}`;
  await ScratchCoupon.updateOne(
    { sourceOrder: order._id },
    { $setOnInsert: { code, retailer: order.retailer, sourceOrder: order._id, discountPaise: rewardPaise, minOrderPaise: 0 } },
    { upsert: true },
  );
  return { code, discountPaise: rewardPaise };
}

app.post('/api/orders', auth, allow('retailer', 'customer'), async (req, res) => {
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
      snapshots.push({ product: product._id, name: product.name, imageUrl: product.imageUrl || product.imageUrls?.[0] || '', imageUrls: product.imageUrls?.length ? product.imageUrls : (product.imageUrl ? [product.imageUrl] : []), packaging: pack.name, quantity: requestItem.quantity, unitPricePaise: pack.pricePaise, conversionUnits: pack.units, nonRefundable: product.nonRefundable === true, scratchOffer: { enabled: selectedOffer.enabled === true, minQuantity: Number(selectedOffer.minQuantity || 0), minSpendPaise: Number(selectedOffer.minSpendPaise || 0), rewardPaise: Number(selectedOffer.rewardPaise || 0) } });
    }

    for (const [productId, units] of stockDemand) {
      const product = products.find((candidate) => candidate._id.toString() === productId);
      const result = await Product.updateOne({ _id: productId, active: true, inStock: { $ne: false }, stockUnits: { $gte: units } }, { $inc: { stockUnits: -units } });
      if (result.modifiedCount !== 1) throw Object.assign(new Error(`Not enough stock for ${product.name}. Refresh the catalog and try again.`), { statusCode: 409 });
      decremented.push({ productId, units });
    }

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
    const orderNo = createOrderNumber();
    const initialStatus = body.paymentMethod === 'upi' ? 'payment_pending' : 'confirmed';
    const order = await Order.create({ orderNo, retailer: req.user.sub, items: snapshots, totalPaise, discountPaise, couponCode, paymentMethod: body.paymentMethod, status: initialStatus, statusHistory: [{ status: initialStatus, note: initialStatus === 'confirmed' ? 'Order placed and auto-confirmed' : 'Payment started', changedBy: req.user.sub }] });
    if (appliedScratchCoupon) await ScratchCoupon.updateOne({ _id: appliedScratchCoupon._id, usedAt: null, reservedOrder: null }, body.paymentMethod === 'upi' ? { $set: { reservedOrder: order._id } } : { $set: { usedAt: new Date() } });
    // COD orders qualify immediately; online orders qualify after Cashfree verification.
    let scratchCoupon = null;
    if (body.paymentMethod === 'cod') {
      scratchCoupon = await createScratchCouponForOrder(order);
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
});

const orderStatuses = z.enum(['confirmed', 'packed', 'assigned', 'dispatched', 'delivered', 'cancelled']);
app.patch('/api/orders/:id/dispatch', auth, allow('admin'), async (req, res) => {
  try {
    const deliveryAgentId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid delivery partner ID').parse(req.body?.deliveryAgentId);
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    const agent = await User.findOne({ _id: deliveryAgentId, role: 'delivery', approvalStatus: { $in: ['approved', null] }, accountStatus: { $nin: ['suspended', 'deleted'] } });
    if (!agent) return res.status(409).json({ error: 'Selected delivery partner is not approved or active.' });
    const order = await Order.findOne({ _id: req.params.id, status: { $in: ['confirmed', 'packed', 'assigned'] } }).populate('retailer', 'name address area');
    if (!order) return res.status(404).json({ error: 'Order is not ready for dispatch or was already cancelled.' });
    order.deliveryAgent = agent._id;
    order.status = 'assigned';
    order.statusHistory.push({ status: 'assigned', note: note || `Assigned to ${agent.name} (${agent.area || 'area not set'})`, changedBy: req.user.sub, at: new Date() });
    await order.save();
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
app.post('/api/payments/cashfree/session', auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    if (!cashfreeConfigured()) return res.status(503).json({ error: 'Cashfree credentials do not match the configured payment environment.' });
    const orderId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.body?.orderId);
    const order = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' });
    if (!order) return res.status(404).json({ error: 'Online payment order not found or already processed' });
    const response = await fetch(`${cashfreeBaseUrl}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-version': '2023-08-01', 'x-client-id': config.cashfree.appId, 'x-client-secret': config.cashfree.secretKey },
      body: JSON.stringify({ order_id: order.orderNo, order_amount: Number((order.totalPaise / 100).toFixed(2)), order_currency: 'INR', customer_details: { customer_id: req.user.sub, customer_name: req.account.name, customer_phone: req.account.phone }, order_meta: req.body?.returnUrl ? { return_url: req.body.returnUrl } : undefined }),
    });
    const data = await response.json();
    if (!response.ok || !data.payment_session_id) {
      if ([401, 403].includes(response.status)) {
        console.error('Cashfree session authentication rejected by provider', { environment: config.cashfree.environment, status: response.status });
        return res.status(502).json({ error: `Cashfree ${config.cashfree.environment} credentials were rejected. Check the matching App ID and Secret Key in the server environment.` });
      }
      return res.status(502).json({ error: data.message || 'Cashfree could not create a payment session' });
    }
    res.json({ paymentSessionId: data.payment_session_id, orderId: order.orderNo, environment: config.cashfree.environment });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to create Cashfree session' });
  }
});

app.post('/api/payments/cashfree/verify', auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    if (!cashfreeConfigured()) return res.status(503).json({ error: 'Cashfree credentials do not match the configured payment environment.' });
    const orderId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.body?.orderId);
    const order = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' });
    if (!order) {
      const alreadyPaid = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi', status: { $nin: ['payment_pending', 'cancelled'] } });
      if (alreadyPaid) return res.json({ paid: true, order: alreadyPaid, orderNo: alreadyPaid.orderNo });
      return res.status(404).json({ error: 'Payment order not found or already processed' });
    }
    const response = await fetch(`${cashfreeBaseUrl}/orders/${encodeURIComponent(order.orderNo)}`, {
      headers: { 'x-api-version': '2023-08-01', 'x-client-id': config.cashfree.appId, 'x-client-secret': config.cashfree.secretKey },
    });
    const data = await response.json();
    if (!response.ok) {
      if ([401, 403].includes(response.status)) {
        console.error('Cashfree verification authentication rejected by provider', { environment: config.cashfree.environment, status: response.status });
        return res.status(502).json({ error: `Cashfree ${config.cashfree.environment} credentials were rejected. Check the matching App ID and Secret Key in the server environment.` });
      }
      return res.status(502).json({ error: data.message || 'Unable to verify Cashfree payment' });
    }
    if (data.order_status !== 'PAID') return res.status(409).json({ error: `Payment is not completed yet (${data.order_status || 'unknown'}).`, paymentStatus: data.order_status || 'UNKNOWN' });
    const providerAmount = Number(data.order_amount);
    if (!Number.isFinite(providerAmount) || Math.round(providerAmount * 100) !== order.totalPaise || data.order_currency !== 'INR') {
      console.error('Cashfree payment amount mismatch', { orderNo: order.orderNo, currency: data.order_currency });
      return res.status(409).json({ error: 'Payment amount or currency does not match this order.' });
    }
    const paidOrder = await Order.findOneAndUpdate(
      { _id: order._id, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' },
      { $set: { status: 'confirmed' }, $push: { statusHistory: { status: 'confirmed', note: 'Payment verified and order auto-confirmed', changedBy: req.user.sub, at: new Date() } } },
      { returnDocument: 'after' },
    );
    if (!paidOrder) return res.status(409).json({ error: 'Payment was already processed.' });
    const scratchCoupon = await createScratchCouponForOrder(paidOrder);
    if (paidOrder.couponCode?.startsWith('SCRATCH-')) await ScratchCoupon.updateOne({ code: paidOrder.couponCode, reservedOrder: paidOrder._id, usedAt: null }, { $set: { usedAt: new Date(), reservedOrder: null } });
    await notifyAdminsOfNewOrder(paidOrder, req.account.name).then((result) => {
      if (!result.sent && result.reason) console.warn(`Order push not sent: ${result.reason}`);
    }).catch((error) => console.error('Order push failed:', error.message));
    res.json({ paid: true, order: paidOrder, orderNo: paidOrder.orderNo, scratchCoupon });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to verify payment' });
  }
});

app.post('/api/payments/cashfree/cancel', auth, allow('retailer', 'customer'), async (req, res) => {
  try {
    const orderId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.body?.orderId);
    await ScratchCoupon.updateOne({ retailer: req.user.sub, reservedOrder: orderId, usedAt: null }, { $set: { reservedOrder: null } });
    // A checkout that never reaches PAID is not a real order. Delete the
    // payment placeholder and release its reserved stock instead of exposing
    // a cancelled order in retailer history or the admin queue.
    const pending = await Order.findOne({ _id: orderId, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' });
    if (!pending) return res.json({ ok: true });
    // Never delete a payment placeholder while Cashfree is still processing:
    // the customer's bank may already have debited them. Keep it hidden from
    // admin until PAID, but return it to the retailer as verification_pending.
    if (cashfreeConfigured()) {
      const response = await fetch(`${cashfreeBaseUrl}/orders/${encodeURIComponent(pending.orderNo)}`, {
        headers: { 'x-api-version': '2023-08-01', 'x-client-id': config.cashfree.appId, 'x-client-secret': config.cashfree.secretKey },
      });
      if (!response.ok && response.status !== 404) return res.json({ ok: false, paymentPending: true, message: 'Payment is still being verified. Please do not pay again.' });
      if (response.status !== 404) {
        const data = await response.json();
        if (data.order_status === 'PAID') {
          const paidOrder = await Order.findOneAndUpdate(
            { _id: pending._id, retailer: req.user.sub, status: 'payment_pending' },
          { $set: { status: 'confirmed' }, $push: { statusHistory: { status: 'confirmed', note: 'Payment verified and order auto-confirmed', changedBy: req.user.sub, at: new Date() } } }, { returnDocument: 'after' },
          );
          if (paidOrder) await notifyAdminsOfNewOrder(paidOrder, req.account.name).catch((error) => console.error('Order push failed:', error.message));
          return res.json({ ok: true, paid: true, order: paidOrder });
        }
        if (!['FAILED', 'EXPIRED', 'CANCELLED'].includes(data.order_status)) {
          return res.json({ ok: false, paymentPending: true, message: `Payment is still being verified (${data.order_status || 'pending'}). Please do not pay again.` });
        }
      }
    }
    const order = await Order.findOneAndDelete({ _id: pending._id, retailer: req.user.sub, paymentMethod: 'upi', status: 'payment_pending' });
    if (!order) return res.json({ ok: true });
    await Promise.all(order.items.map((item) => Product.updateOne({ _id: item.product }, { $inc: { stockUnits: item.conversionUnits * item.quantity } })));
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to cancel payment' });
  }
});

app.patch('/api/orders/:id/status', auth, allow('admin', 'delivery'), approvedDelivery, async (req, res) => {
  try {
    const status = orderStatuses.parse(req.body?.status);
    const note = z.string().trim().max(300).optional().parse(req.body?.note) || '';
    if (req.user.role === 'delivery' && !['dispatched', 'delivered'].includes(status)) return res.status(403).json({ error: 'Delivery staff can only mark orders dispatched or delivered' });
    const query = req.user.role === 'delivery'
      ? { _id: req.params.id, deliveryAgent: req.user.sub, status: { $in: ['confirmed', 'packed', 'assigned', 'dispatched'] } }
      : { _id: req.params.id };
    if (status === 'cancelled') query.status = { $ne: 'cancelled' };
    if (req.user.role === 'admin' && ['assigned', 'dispatched'].includes(status)) return res.status(400).json({ error: 'Choose a delivery partner using Dispatch order.' });
    const update = { $set: { status, ...(req.user.role === 'delivery' ? { deliveryAgent: req.user.sub } : {}) }, $push: { statusHistory: { status, note, changedBy: req.user.sub, at: new Date() } } };
    const order = await Order.findOneAndUpdate(query, update, { returnDocument: 'after', runValidators: true }).populate('retailer', 'name address area');
    if (!order) return res.status(404).json({ error: 'Order not found, already cancelled, or not assigned to this delivery user' });
    if (status === 'delivered') { order.deliveredAt = new Date(); await order.save(); }
    if (status === 'delivered' && order.deliveryAgent) await User.updateOne({ _id: order.deliveryAgent }, { $inc: { 'deliveryStats.ordersDelivered': 1 } });
    if (status === 'cancelled') {
      await Promise.all(order.items.map((item) => Product.updateOne(
        { _id: item.product },
        { $inc: { stockUnits: item.conversionUnits * item.quantity } },
      )));
    }
    const pushes = [notifyRetailerOfOrderUpdate(order, status)
      .then((result) => { if (!result.sent && result.reason) console.warn(`Retailer order-status push not sent: ${result.reason}`); })
      .catch((error) => console.error('Retailer order-status notification failed:', error.message))];
    if (req.user.role === 'delivery') {
      pushes.push(notifyAdminsOfOrderUpdate(order, status)
        .then((result) => { if (!result.sent && result.reason) console.warn(`Admin delivery-update push not sent: ${result.reason}`); })
        .catch((error) => console.error('Admin delivery-update notification failed:', error.message)));
    }
    await Promise.all(pushes);
    res.json(order);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});



const returnReq = z.object({reason:z.string().trim().min(3).max(500),refundMethod:z.enum(['cash','upi']),upiId:z.string().trim().max(100).optional()}).superRefine((v,c)=>{if(v.refundMethod==='upi'&&!v.upiId)c.addIssue({code:'custom',message:'UPI ID is required for online refund',path:['upiId']});});
app.post('/api/orders/:id/return', auth, allow('retailer', 'customer'), async(req,res)=>{ try { const b=returnReq.parse(req.body); const order=await Order.findOne({_id:req.params.id,retailer:req.user.sub,status:'delivered'}); if(!order)return res.status(404).json({error:'Delivered order not found'}); if((order.items||[]).some((item)=>item&&item.nonRefundable===true))return res.status(403).json({error:'This order contains non-refundable items and cannot be returned'}); const delivered=order.deliveredAt||order.updatedAt; if(Date.now()-new Date(delivered).getTime()>7*24*60*60*1000)return res.status(410).json({error:'Return window has expired'}); if(order.returnRequest?.status&&order.returnRequest.status!=='none')return res.status(409).json({error:'Return request already exists'}); order.returnRequest={status:'requested',requestedAt:new Date(),reason:b.reason,refundMethod:b.refundMethod,upiId:b.refundMethod==='upi'?b.upiId:''}; await order.save(); notifyAdminsOfReturnUpdate(order,'New return request needs review').catch((e)=>console.error('Return request notification failed:',e.message)); res.status(201).json(order); }catch(e){res.status(400).json({error:e.message});} });
app.patch('/api/orders/:id/return/review', auth, allow('admin'), async(req,res)=>{ const decision=z.enum(['accepted','rejected']).safeParse(req.body?.status); if(!decision.success)return res.status(400).json({error:'status must be accepted or rejected'}); const o=await Order.findOneAndUpdate({_id:req.params.id,'returnRequest.status':'requested'},{$set:{'returnRequest.status':decision.data,'returnRequest.adminNote':String(req.body?.note||'').slice(0,300)}},{returnDocument:'after'}); if(!o)return res.status(404).json({error:'Pending return request not found'}); res.json(o); });
app.patch('/api/orders/:id/return/assign', auth, allow('admin'), async(req,res)=>{ const id=z.string().regex(/^[a-f\d]{24}$/i).safeParse(req.body?.deliveryAgentId); if(!id.success)return res.status(400).json({error:'Invalid delivery partner ID'}); const agent=await User.findOne({_id:id.data,role:'delivery',approvalStatus:'approved',accountStatus:'active'}); if(!agent)return res.status(409).json({error:'Selected delivery partner is not approved or active'}); const o=await Order.findOneAndUpdate({_id:req.params.id,'returnRequest.status':'accepted'},{$set:{'returnRequest.pickupAgent':agent._id}},{returnDocument:'after'}).populate('retailer','name phone address area'); if(!o)return res.status(409).json({error:'Return must be accepted before pickup assignment'}); notifyPickupAgentOfReturn(agent._id,o,o.retailer?.name,o.retailer?.address).then((result)=>{if(!result.sent&&result.reason)console.warn(`Return pickup push not sent: ${result.reason}`);}).catch((e)=>console.error('Return assignment notification failed:',e.message)); res.json(o); });
app.patch('/api/orders/:id/return/status', auth, allow('admin','delivery'), async(req,res)=>{ const action=z.enum(['picked_up','received','paid']).safeParse(req.body?.status); if(!action.success)return res.status(400).json({error:'Invalid return status'}); const query={_id:req.params.id}; if(req.user.role==='delivery'){query['returnRequest.pickupAgent']=req.user.sub;if(action.data!=='picked_up')return res.status(403).json({error:'Delivery staff can only mark the return as picked up. Only admin can mark it received.'});} const o=await Order.findOne(query); if(!o)return res.status(404).json({error:'Return order not found'}); const allowed={picked_up:['accepted'],received:['picked_up'],paid:['received','refund_pending']}[action.data]; if(!allowed.includes(o.returnRequest?.status))return res.status(409).json({error:'Return steps must be completed in sequence'}); if(action.data==='paid'&&o.returnRequest.refundMethod!=='cash')return res.status(409).json({error:'Online refunds are issued by the payment gateway after item receipt'}); o.returnRequest.status=action.data; if(action.data==='picked_up')o.returnRequest.pickupAt=new Date();if(action.data==='received')o.returnRequest.receivedAt=new Date();if(action.data==='paid')o.returnRequest.refundedAt=new Date();await o.save();
 if(req.user.role==='delivery'&&action.data==='picked_up'){notifyAdminsOfReturnUpdate(o,'Return picked up, waiting to be marked received').catch((e)=>console.error('Return pickup notification failed:',e.message));}
 if(action.data==='received' && o.returnRequest.refundMethod==='upi' && o.paymentMethod==='upi'){
   if(!cashfreeConfigured()) return res.status(503).json({error:'Cashfree refund credentials do not match the configured environment; refund remains pending', order:o});
   const refundId=`RET${String(o._id).replace(/[^a-zA-Z0-9]/g,'').slice(-20)}`;
   const response=await fetch(`${cashfreeBaseUrl}/orders/${encodeURIComponent(o.orderNo)}/refunds`,{method:'POST',headers:{'Content-Type':'application/json','x-api-version':'2023-08-01','x-client-id':config.cashfree.appId,'x-client-secret':config.cashfree.secretKey},body:JSON.stringify({refund_amount:Number((o.totalPaise/100).toFixed(2)),refund_id:refundId,refund_note:'Return received'})});
   const data=await response.json();if(!response.ok)return res.status(502).json({error:data.message||'Cashfree refund request failed; item is received and refund must be reconciled',order:o});o.returnRequest.status='refund_pending';o.returnRequest.refundReference=data.cf_refund_id||refundId;await o.save();
 }
 res.json(o); });
app.get('/api/admin/reports/routes', auth, allow('admin'), async (_, res) => {
  const rows = await Order.aggregate([{ $match: { status: { $ne: 'payment_pending' } } }, { $lookup: { from: 'users', localField: 'retailer', foreignField: '_id', as: 'retailer' } }, { $unwind: { path: '$retailer', preserveNullAndEmptyArrays: true } }, { $group: { _id: { area: { $ifNull: ['$retailer.area', 'Unknown'] }, status: '$status' }, orders: { $sum: 1 }, valuePaise: { $sum: '$totalPaise' } } }, { $sort: { '_id.area': 1, '_id.status': 1 } }]);
  res.json({ routes: rows.map((r) => ({ area: r._id.area, status: r._id.status, orders: r.orders, valuePaise: r.valuePaise })) });
});

app.use((error, _, res, next) => {
  if (res.headersSent) return next(error);
  res.status(400).json({ error: error.message || 'Invalid request' });
});
app.use((_, res) => res.status(404).json({ error: 'Route not found' }));
