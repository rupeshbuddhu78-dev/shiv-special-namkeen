import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderNumber } from '../src/order-number.js';

const cashfreeOrderIdPattern = /^[A-Za-z0-9_-]{3,45}$/;

test('Cashfree order reference uses only supported characters and is within length limits', () => {
  const orderNo = createOrderNumber(new Date('2026-12-14T09:00:00.000Z'), 'a1b2');
  assert.match(orderNo, cashfreeOrderIdPattern);
  assert.match(orderNo, /^SHIV-2026-\d{8}-A1B2$/);
});

test('generated Cashfree order references never contain UTF-8 replacement or control characters', () => {
  for (let index = 0; index < 500; index += 1) {
    assert.match(createOrderNumber(), cashfreeOrderIdPattern);
  }
});
