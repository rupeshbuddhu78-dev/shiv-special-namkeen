import 'dotenv/config';
import { resolveCloudinaryCredentials } from './cloudinary-config.js';
import { normalizeCashfreeEnvironment } from './cashfree-config.js';
import { APPROVED_OTP_TEMPLATE } from './twofactor-sms.js';
const cashfreeEnvironment = normalizeCashfreeEnvironment(process.env.CASHFREE_ENVIRONMENT);
if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === 'dev-only-change-me')) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters in production');
}
export const config = {
  port: Number(process.env.PORT || 4000),
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/shiv_special_namkeen',
  jwtSecret: process.env.JWT_SECRET || 'development-only-change-me',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  cloudinary: resolveCloudinaryCredentials(process.env),
  cashfree: {
    appId: (process.env.CASHFREE_APP_ID || '').trim(),
    secretKey: (process.env.CASHFREE_SECRET_KEY || '').trim(),
    environment: cashfreeEnvironment,
  },
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  twoFactor: {
    apiKey: (process.env.TWO_FACTOR_API_KEY || '').trim(),
    otpTemplate: (process.env.TWO_FACTOR_OTP_TEMPLATE || APPROVED_OTP_TEMPLATE).trim() || APPROVED_OTP_TEMPLATE,
  },
};
