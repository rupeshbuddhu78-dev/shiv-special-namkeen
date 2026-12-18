import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cashfreeBaseUrl,
  cashfreeCredentialsMatch,
  normalizeCashfreeEnvironment,
} from '../src/cashfree-config.js';

test('Cashfree environment aliases normalize to the intended mode', () => {
  for (const value of ['production', 'PROD', 'live']) {
    assert.equal(normalizeCashfreeEnvironment(value), 'production');
  }
  for (const value of [undefined, '', 'sandbox', 'TEST']) {
    assert.equal(normalizeCashfreeEnvironment(value), 'sandbox');
  }
  assert.equal(normalizeCashfreeEnvironment('unexpected'), 'invalid');
});

test('Cashfree production and sandbox use their separate API hosts', () => {
  assert.equal(cashfreeBaseUrl('production'), 'https://api.cashfree.com/pg');
  assert.equal(cashfreeBaseUrl('sandbox'), 'https://sandbox.cashfree.com/pg');
  assert.equal(cashfreeBaseUrl('invalid'), null);
});

test('Cashfree rejects missing or mismatched credential modes without exposing values', () => {
  assert.equal(cashfreeCredentialsMatch('production', 'PROD_APP', 'PROD_SECRET'), true);
  assert.equal(cashfreeCredentialsMatch('sandbox', 'TEST_APP', 'TEST_SECRET'), true);
  assert.equal(cashfreeCredentialsMatch('production', 'TEST_APP', 'TEST_SECRET'), false);
  assert.equal(cashfreeCredentialsMatch('sandbox', 'PROD_APP', 'PROD_SECRET'), false);
  assert.equal(cashfreeCredentialsMatch('production', '', ''), false);
  assert.equal(cashfreeCredentialsMatch('invalid', 'PROD_APP', 'PROD_SECRET'), false);
});
