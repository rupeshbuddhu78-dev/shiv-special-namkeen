import 'dotenv/config';
export const config={port:Number(process.env.PORT||4000),mongoUri:process.env.MONGODB_URI||'',jwtSecret:process.env.JWT_SECRET||'dev-only-change-me',corsOrigin:process.env.CORS_ORIGIN||'*'};
