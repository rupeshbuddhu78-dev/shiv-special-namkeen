# Shiv Special Namkeen

Flutter app for admins, retailers and delivery staff, backed by a Node.js/Express API and MongoDB. The blue-and-gold brand splash uses the bundled Shiv Namkeen logo; the current phone/password login screen is retained.

## Retailer and admin workflow

Retailers browse products, choose a package size, add packs to their cart, and place a cash-on-delivery order. New orders start as `pending` and appear in both the retailer's order list and the admin dashboard. Admins can confirm, pack, dispatch, mark delivered or cancel an order. Placing an order reserves stock; cancellation restores it. Product stock is recorded as individual pieces and package options convert each bag or packet into piece counts.

The seed data includes Tasty Mixture with a 30-piece `1 bag` at ₹22,000 and a 12-piece `1 packet` at ₹733, plus two demo namkeen products. Re-running the seed updates the demo catalog but preserves the current stock count. Demo account passwords must be supplied through environment variables.

## Run backend

```bash
cd backend
cp .env.example .env
npm ci
npm test
npm run seed
npm run dev
```

Set `MONGODB_URI` and a random `JWT_SECRET` of at least 32 characters for production. Product image uploads use Cloudinary when configured; otherwise images up to 5 MB are stored as data URLs in MongoDB. The backend exposes `/health`, `/api/auth`, `/api/products` and `/api/orders`, with role checks on protected endpoints.

## Run or build the mobile app

```bash
cd mobile_app
flutter pub get
flutter run
flutter build apk --release
```

The app targets Flutter 3.22 or newer. Configure a private production signing key before distributing a store release.

## Scope

This is an MVP ordering and stock workflow. Razorpay, Firebase notifications, Google Maps, reporting exports and full accounting are not included. No production secrets are committed.
