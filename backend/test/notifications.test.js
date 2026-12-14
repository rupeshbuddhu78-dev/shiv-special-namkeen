import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';
import { orderStatusLabel } from '../src/notifications.js';

test('dispatched orders are labelled Out for delivery in retailer notifications', () => {
  assert.equal(orderStatusLabel('dispatched'), 'Out for delivery');
  assert.equal(orderStatusLabel('assigned'), 'Delivery partner assigned');
  assert.equal(orderStatusLabel('delivered'), 'Order delivered');
});

test('Cashfree and notification lifecycle routes are registered', () => {
  const routes = app._router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({ path: layer.route.path, methods: layer.route.methods }));
  for (const [path, method] of [
    ['/api/notifications/token', 'put'],
    ['/api/notifications/token', 'delete'],
    ['/api/payments/cashfree/session', 'post'],
    ['/api/payments/cashfree/verify', 'post'],
    ['/api/orders/:id/dispatch', 'patch'],
    ['/api/orders/:id/status', 'patch'],
  ]) {
    assert.ok(routes.some((route) => route.path === path && route.methods[method]), `${method.toUpperCase()} ${path} is missing`);
  }
});
