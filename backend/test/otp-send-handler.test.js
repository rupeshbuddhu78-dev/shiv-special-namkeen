import test from 'node:test';
import assert from 'node:assert/strict';
import { createOtpSendHandler } from '../src/otp-send-handler.js';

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
