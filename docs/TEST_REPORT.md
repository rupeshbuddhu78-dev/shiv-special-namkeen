# Test Report

## Passed

- `npm test` — packaging conversion test: 2 bundles × 10 + 1 bag × 300 = 320 base units.

## Not run / blocked

- Flutter widget tests: Flutter SDK was not available at initial implementation; run after SDK setup.
- MongoDB integration tests: require a configured MongoDB instance, preferably a replica set for transactions.
- Concurrent inventory tests: inventory reservation service is not yet implemented.
- Razorpay webhook/signature tests: require sandbox credentials and webhook fixtures.

The project must not be considered production-ready until the blocked suites pass.
