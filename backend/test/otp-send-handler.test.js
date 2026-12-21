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

test('2Factor OTP sender requests SMS with approved template and never uses a voice route', async () => {
  let requestedUrl;
  const send = createTwoFactorSmsSender({
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return { ok: true, status: 200, text: async () => '{"Status":"Success"}' };
    },
  });

  await send('+919876543210', '123456');

  const url = new URL(requestedUrl);
  assert.equal(url.pathname, '/API/V1/test-key/SMS/9876543210/123456/Shiv%20Special');
  assert.match(url.pathname, /\/SMS\//);
  assert.doesNotMatch(url.pathname, /VOICE|CALL/i);
});
