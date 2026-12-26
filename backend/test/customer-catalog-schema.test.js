import assert from 'node:assert/strict';
import test from 'node:test';
import { User, Product, Order } from '../src/models.js';

test('customer is an allowed user role alongside seller and delivery', () => {
  assert.deepEqual(User.schema.path('role').enumValues, ['admin', 'retailer', 'customer', 'delivery', 'supplier']);
});

test('products have seller/customer/both audiences and saved per-product scratch rules', () => {
  assert.deepEqual(Product.schema.path('audience').enumValues, ['retailer', 'customer', 'both']);
  assert.ok(Product.schema.path('scratchOffer.enabled'));
  assert.ok(Product.schema.path('scratchOffer.minQuantity'));
  assert.ok(Product.schema.path('scratchOffer.minSpendPaise'));
  assert.ok(Product.schema.path('scratchOffer.rewardPaise'));
  assert.ok(Product.schema.path('packaging.onlineScratchOffer.rewardPaise'));
  assert.ok(Product.schema.path('packaging.codScratchOffer.rewardPaise'));
});

test('orders retain offer rules as a purchase-time item snapshot', () => {
  const item = Order.schema.path('items').schema;
  assert.ok(item.path('scratchOffer.enabled'));
  assert.ok(item.path('scratchOffer.minQuantity'));
  assert.ok(item.path('scratchOffer.minSpendPaise'));
  assert.ok(item.path('scratchOffer.rewardPaise'));
});
