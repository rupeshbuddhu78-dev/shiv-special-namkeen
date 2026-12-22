import test from 'node:test';
import assert from 'node:assert/strict';
import { createOtpSendHandler } from '../src/otp-send-handler.js';
import { createTwoFactorSmsSender } from '../src/twofactor-sms.js';

test('OTP route handlers bind their purpose and ignore Express next', async () => {
  const req = { body: {} };
  const res = {};
  const next = () => {};

  for (const [purpose, configuredPurpose] of [
    ['registration', undefined],
    ['password-reset', 'password-reset'],
  ]) {
    const calls = [];
    const sendOtp = (...args) => {
      calls.push(args);
      return 'sent';
    };
    const handler = configuredPurpose
      ? createOtpSendHandler(sendOtp, configuredPurpose)
      : createOtpSendHandler(sendOtp);

    assert.equal(await handler(req, res, next), 'sent');
    assert.deepEqual(calls, [[req, res, purpose]]);
  }
});

test('2Factor OTP sender uses AUTOGEN SMS route with approved template and returns session id', async () => {
  let requestedUrl;
  const sender = createTwoFactorSmsSender({
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return { ok: true, status: 200, text: async () => '{"Status":"Success","Details":"e109d344-4413-493b-97ea-9e949e418847"}' };
    },
  });

  const { sessionId } = await sender.sendOtp('+919876543210');

  const url = new URL(requestedUrl);
  assert.equal(url.pathname, '/API/V1/test-key/SMS/9876543210/AUTOGEN/OTP1');
  assert.match(url.pathname, /\/SMS\//);
  assert.doesNotMatch(url.pathname, /VOICE|CALL/i);
  assert.equal(sessionId, 'e109d344-4413-493b-97ea-9e949e418847');
});

test('2Factor OTP sender verifies via SMS/VERIFY and rejects mismatched OTP', async () => {
  let requestedUrl;
  const sender = createTwoFactorSmsSender({
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return { ok: true, status: 200, text: async () => '{"Status":"Success","Details":"Matched"}' };
    },
  });

  await sender.verifyOtp('e109d344-4413-493b-97ea-9e949e418847', '123456');

  const url = new URL(requestedUrl);
  assert.equal(url.pathname, '/API/V1/test-key/SMS/VERIFY/e109d344-4413-493b-97ea-9e949e418847/123456');
  assert.doesNotMatch(url.pathname, /VOICE|CALL/i);

  const failing = createTwoFactorSmsSender({
    apiKey: 'test-key',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"Status":"Error","Details":"OTP Mismatch"}' }),
  });
  await assert.rejects(() => failing.verifyOtp('e109d344-4413-493b-97ea-9e949e418847', '000000'), /OTP Mismatch/);
});
