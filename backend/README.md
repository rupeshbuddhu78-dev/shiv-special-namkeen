# Shiv Special Namkeen API

## Configuration
Copy `.env.example` to `.env`, set `MONGODB_URI` and a strong `JWT_SECRET`, then run `npm install` and `npm start`. Configure either Cloudinary's standard `CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>` or all three values (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) to enable image uploads; without valid Cloudinary credentials, `POST /api/uploads/image` returns an actionable error and does not save a database fallback. Do not commit real credentials. Seed the configured accounts with `npm run seed` after setting the three `SEED_*_PASSWORD` values. To send order alerts, set `FIREBASE_SERVICE_ACCOUNT_JSON` to the Firebase project's service-account JSON in your hosting provider's encrypted environment settings (or use Google Application Default Credentials); never put a service-account key in Git. Sign in to the Android app as an admin and allow notifications so that device token is registered with the API.

## API contract
- `POST /api/auth/login` accepts `{phone,password}` and returns `{token,user:{id,name,phone,email,address,avatarUrl,role}}`.
- `POST /api/auth/logout` revokes the caller's current token by incrementing the persisted session version.
- `PUT/DELETE /api/notifications/token` register or remove an FCM device registration token for the authenticated admin only. A successful retailer order triggers a push to registered admin devices when Firebase Admin credentials are configured.
- `GET/PATCH /api/users/me` reads or updates the caller's name, email, address, and avatar URL.
- `POST /api/uploads/image` requires an authenticated caller and multipart field `image`. JPEG, PNG, and WebP images up to 5 MB are accepted; the optional `folder` field may be `products` or `profiles`. Images are stored only in Cloudinary under `shiv-special-namkeen/products` or `shiv-special-namkeen/profiles`; if Cloudinary is unavailable the endpoint returns an error and does not save a database fallback. Response is `{url}`.
- `GET /api/products` is limited to admin and retailer roles. Product create/update/delete are admin-only. Delete permanently removes the product document; stock availability is persisted in `inStock` and out-of-stock items cannot be ordered. Products use their database ID as the identifier and include `description`, `wholesalePricePaise`, packaging and stock units; no SKU is required.
- `GET /api/orders` returns all orders to admins, the caller's orders to retailers, and only orders assigned to the caller to delivery users. Status updates are limited to admins and the delivery agent assigned to that order.

All protected APIs use `Authorization: Bearer <token>`. Newly-issued tokens are invalidated by logout. Set an assignment via an order's `deliveryAgent` field when assigning delivery work.
