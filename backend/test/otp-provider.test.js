import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOtpProviderResponse } from '../src/app.js';

test('OTP provider parser accepts a Google Apps Script JSON response', () => {
  assert.deepEqual(parseOtpProviderResponse('{"ok":true,"requestId":"abc"}', 'application/json'), { ok: true, requestId: 'abc' });
});

test('OTP provider parser explains an Apps Script deployment page', () => {
  assert.throws(
    () => parseOtpProviderResponse('<html>Script function not found: doPost</html>', 'text/html'),
    /not deployed as a Google Apps Script web app/,
  );
});

test('OTP provider parser rejects empty responses with an actionable error', () => {
  assert.throws(
    () => parseOtpProviderResponse('', 'text/html'),
    /empty response.*Apps Script web app deployment/,
  );
});
