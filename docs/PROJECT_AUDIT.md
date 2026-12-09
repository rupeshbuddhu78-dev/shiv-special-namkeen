# Project Audit — Shiv Special Namkeen

## Existing functionality

- Node.js/Express API with MongoDB/Mongoose models for users, products and orders.
- bcrypt password hashing, JWT access-token middleware, Helmet, CORS middleware, rate limiting and Zod validation.
- Server-side product packaging price lookup and integer-paise order totals.
- One Flutter app source with Material 3 branding, splash, login, retailer/admin starter dashboard, product asset and navigation shell.
- Packaging conversion unit test for 2 bundles + 1 bag = 320 base units.

## Critical gaps found

- Login UI previously allowed a user to select a role. This must be removed; the backend role is authoritative.
- Registration must never accept `admin` or arbitrary privileged roles from a public request.
- Refresh-token rotation, token revocation, password reset/OTP, account suspension and audit logs are not yet complete.
- Inventory is checked but not reserved/deducted transactionally; concurrent-order overselling is not yet solved.
- The current data model does not yet contain the complete accounting, delivery, payments, invoice, notification, ledger and inventory movement collections required by the specification.
- Flutter screens are a starter shell; many buttons are visual placeholders and do not yet call the API.
- Razorpay, Firebase, Cloudinary and Google Maps require external credentials and are not implemented end-to-end.
- Dashboard values in the starter UI are sample presentation values and must not be treated as production analytics.

## Security issues

- Production must not use the development JWT fallback or wildcard CORS.
- Public registration must be retailer-only; admin and delivery users must be provisioned by admin.
- Payment, stock and accounting operations require server-side verification and MongoDB transactions.
- HTTPS, MongoDB authentication/replica-set configuration, secret management, webhook idempotency and sensitive-log redaction remain deployment requirements.

## Required fixes

1. Backend-controlled role login and retailer-only public registration.
2. Refresh-token rotation/revocation and secure logout.
3. Modular models/routes/services for all required business domains.
4. Conditional atomic stock reservation/release and movement history.
5. Full order lifecycle with delivery assignment and OTP.
6. Razorpay signature/webhook verification, accounting and invoice services.
7. Flutter feature-based screens wired to API with loading/error/empty states.
8. Integration, authorization, concurrency, payment, accounting and Flutter tests.

## Audit conclusion

The repository is a functional foundation/MVP, not a production-complete business system. The APK can be used to test the current UI foundation, but commercial use requires the remaining items above to be implemented and configured.
