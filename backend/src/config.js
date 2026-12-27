import 'dotenv/config';
import { resolveCloudinaryCredentials } from './cloudinary-config.js';
import { normalizeCashfreeEnvironment } from './cashfree-config.js';
import { APPROVED_OTP_TEMPLATE } from './twofactor-sms.js';
const cashfreeEnvironment = normalizeCashfreeEnvironment(process.env.CASHFREE_ENVIRONMENT);
export function parseCorsOrigins(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '*') return [];
  return [...new Set(raw.split(',').map((item) => item.trim()).filter(Boolean).map((origin) => {
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
      return parsed.origin;
    } catch {
      return null;
    }
  }).filter(Boolean))];
}
if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === 'dev-only-change-me')) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters in production');
}
export const config = {
  port: Number(process.env.PORT || 4000),
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/shiv_special_namkeen',
  jwtSecret: process.env.JWT_SECRET || 'development-only-change-me',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGIN),
  cloudinary: resolveCloudinaryCredentials(process.env),
  cashfree: {
    appId: (process.env.CASHFREE_APP_ID || '').trim(),
    secretKey: (process.env.CASHFREE_SECRET_KEY || '').trim(),
    environment: cashfreeEnvironment,
  },
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  payments: {
    // Cashfree webhook signing secret from the merchant dashboard.
    webhookSecret: (process.env.CASHFREE_WEBHOOK_SECRET || '').trim(),
    // Optional server-controlled return URL (https). When set it always
    // overrides client-supplied redirect destinations.
    returnUrl: (process.env.CASHFREE_RETURN_URL || '').trim(),
    webhookMaxAgeMs: Number(process.env.PAYMENT_WEBHOOK_MAX_AGE_MS || 10 * 60_000),
    reconciliationIntervalMs: Number(process.env.PAYMENT_RECONCILIATION_INTERVAL_MS || 5 * 60_000),
    reconciliationBatch: Number(process.env.PAYMENT_RECONCILIATION_BATCH || 50),
    // Server-side maximum order amount (paise). Default ₹1,00,000.
    maxOrderPaise: Number(process.env.PAYMENT_MAX_ORDER_PAISE || 10_000_000),
  },
  twoFactor: {
    apiKey: (process.env.TWO_FACTOR_API_KEY || '').trim(),
    otpTemplate: (process.env.TWO_FACTOR_OTP_TEMPLATE || APPROVED_OTP_TEMPLATE).trim() || APPROVED_OTP_TEMPLATE,
  },
};
