import 'dotenv/config';

const rawJwtSecret = process.env.JWT_SECRET;
const production = process.env.NODE_ENV === 'production';
const developerJwtSecret = 'dev-only-change-me';

if (production && (!rawJwtSecret || rawJwtSecret.trim().length < 32 || rawJwtSecret === developerJwtSecret)) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters in production');
}

export const config={port:Number(process.env.PORT||4000),mongoUri:process.env.MONGODB_URI||'',jwtSecret:rawJwtSecret||developerJwtSecret,corsOrigin:process.env.CORS_ORIGIN||'*',cloudinary:{cloudName:process.env.CLOUDINARY_CLOUD_NAME||'',apiKey:process.env.CLOUDINARY_API_KEY||'',apiSecret:process.env.CLOUDINARY_API_SECRET||''}};
