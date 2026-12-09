# Shiv Special Namkeen

Single Flutter app with role-aware screens for Admin, Retailer and Delivery staff, plus a Node.js/Express REST API and MongoDB models. The UI follows the supplied blueprint: deep royal blue, bright yellow, rounded cards, splash/login, retailer dashboard and admin overview.

## Run backend
```bash
cd backend
cp .env.example .env
npm install
npm test
npm run dev
```
Set `MONGODB_URI` and a strong `JWT_SECRET` before production use. The server exposes `/health`, `/api/auth`, `/api/products`, and `/api/orders`; all protected routes use JWT and server-side role checks.

## Run mobile app
Flutter was not installed in the build sandbox, so the source is included and ready for any Flutter 3.22+ environment:
```bash
cd mobile_app
flutter pub get
flutter run
flutter build apk --release
```

## Important
This delivery is a working foundation/MVP source, not a claim that Razorpay, Firebase, Cloudinary, Google Maps, PDF/Excel exports, full accounting, and every screen from the master prompt are production-complete. Add those integrations with real credentials and complete the remaining modules before commercial launch. No production secrets are included.
