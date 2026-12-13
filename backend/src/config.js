import 'dotenv/config';
import { resolveCloudinaryCredentials } from './cloudinary-config.js';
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
    // Keep this app on Cashfree sandbox until live payments are explicitly reviewed.
    environment: 'sandbox',
  },
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  brevo: {
    apiKey: (process.env.BREVO_API_KEY || '').trim(),
    senderEmail: (process.env.BREVO_SENDER_EMAIL || '').trim(),
    senderName: (process.env.BREVO_SENDER_NAME || 'Shiv Special Namkeen').trim(),
  },
};
