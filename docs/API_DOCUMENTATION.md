# API overview

- `GET /health`
- `POST /api/auth/register` body `{name, phone, password, role}`
- `POST /api/auth/login` body `{phone, password}`
- `GET /api/products` authenticated
- `POST /api/products` admin only
- `GET /api/orders` authenticated; retailers see their own orders
- `POST /api/orders` retailer only; server recalculates totals from product packaging snapshots
- `PATCH /api/orders/:id/status` admin or delivery

Money is stored as integer paise. Inventory conversion uses the configured smallest-unit conversion, so a 10-unit bundle and 300-unit bag produce 320 units for 2 bundles + 1 bag.
