import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cashfreeBaseUrl,
  cashfreeCredentialsPresent,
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

test('Cashfree requires both credentials and a valid environment without exposing values', () => {
  assert.equal(cashfreeCredentialsPresent('production', 'APP_ID', 'SECRET'), true);
  assert.equal(cashfreeCredentialsPresent('sandbox', 'APP_ID', 'SECRET'), true);
  assert.equal(cashfreeCredentialsPresent('production', '', 'SECRET'), false);
  assert.equal(cashfreeCredentialsPresent('production', 'APP_ID', ''), false);
  assert.equal(cashfreeCredentialsPresent('invalid', 'APP_ID', 'SECRET'), false);
});
