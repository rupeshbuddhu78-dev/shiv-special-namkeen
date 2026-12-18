import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import jwt from 'jsonwebtoken';
import { app, profileUpdateSchema, adminRetailerUpdateSchema, adminAccountUpdateSchema, accountStatusSchema, normalizePhone } from '../src/app.js';
import { token } from '../src/auth.js';
import { config } from '../src/config.js';

test('profile phone edits normalize formatting and reject invalid values', () => {
  const parsed = profileUpdateSchema.parse({ phone: ' +1 (415) 555-2671 ' });
  assert.equal(parsed.phone, '+14155552671');
  assert.equal(normalizePhone('020 7946-0958'), '02079460958');
  assert.throws(() => profileUpdateSchema.parse({ phone: 'not a number' }));
  assert.throws(() => profileUpdateSchema.parse({ phone: '1234567' }));
});

test('JWT includes current session version for revocation checks', () => {
  const jwtToken = token({ _id: { toString: () => 'user-123' }, role: 'retailer', sessionVersion: 7 });
  const payload = jwt.verify(jwtToken, config.jwtSecret);
  assert.equal(payload.sub, 'user-123');
  assert.equal(payload.sessionVersion, 7);
  assert.equal(payload.exp, undefined, 'persistent sessions must not expire by time');
});

test('production config rejects absent and weak JWT secrets without revealing secret values', () => {
  for (const secret of ['', 'short', 'dev-only-change-me']) {
    const env = { ...process.env, NODE_ENV: 'production' };
    delete env.JWT_SECRET;
    if (secret) env.JWT_SECRET = secret;
    assert.throws(
      () => execFileSync(process.execPath, ['--input-type=module', '-e', "import('./src/config.js')"], { cwd: new URL('..', import.meta.url), env, encoding: 'utf8', stdio: 'pipe' }),
      (error) => {
        const output = `${error.stdout || ''}${error.stderr || ''}`;
        assert.match(output, /JWT_SECRET must be configured/);
        assert.equal(secret ? output.includes(secret) : false, false);
        return true;
      },
    );
  }
});

test('production config accepts a sufficiently long secret without logging it', () => {
  const secret = 'a-strong-production-secret-with-more-than-32-characters';
  const env = { ...process.env, NODE_ENV: 'production', JWT_SECRET: secret };
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', "import('./src/config.js')"], { cwd: new URL('..', import.meta.url), env, encoding: 'utf8' });
  assert.equal(output, '');
  assert.equal(output.includes(secret), false);
});

test('admin retailer edits accept allowed profile and service-area fields only', () => {
  const parsed = adminRetailerUpdateSchema.parse({ name: 'Retail Shop', phone: '9876543210', area: 'Samastipur' });
  assert.equal(parsed.phone, '9876543210');
  assert.equal(parsed.area, 'Samastipur');
  assert.throws(() => adminRetailerUpdateSchema.parse({ role: 'admin' }));
  assert.throws(() => adminRetailerUpdateSchema.parse({ area: 'Outside area' }));
  assert.throws(() => adminRetailerUpdateSchema.parse({}));
});

test('admin lifecycle status only accepts active and suspended account states', () => {
  assert.equal(accountStatusSchema.parse('suspended'), 'suspended');
  assert.equal(accountStatusSchema.parse('active'), 'active');
  assert.throws(() => accountStatusSchema.parse('deleted'));
  assert.equal(adminAccountUpdateSchema.parse({ name: 'Delivery User', area: 'Samastipur' }).name, 'Delivery User');
});

test('admin retailer list, detail and account lifecycle routes are registered', () => {
  const registered = app._router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({ path: layer.route.path, methods: layer.route.methods }));
  for (const [path, method] of [
    ['/api/admin/accounts/pending', 'get'],
    ['/api/admin/accounts/:id/approve', 'patch'],
    ['/api/admin/locations', 'put'],
    ['/api/locations', 'get'],
    ['/api/users/deletion-request', 'post'],
    ['/api/orders/:id/return', 'post'],
    ['/api/orders/:id/return/review', 'patch'],
    ['/api/orders/:id/return/assign', 'patch'],
    ['/api/orders/:id/return/status', 'patch'],
    ['/api/admin/retailers', 'get'],
    ['/api/admin/retailers/list', 'get'],
    ['/api/admin/retailers/:id', 'delete'],
    ['/api/admin/retailers/:id/approve', 'patch'],
    ['/api/admin/retailers/:id/reject', 'patch'],
    ['/api/admin/retailers/:id/status', 'patch'],
    ['/api/admin/delivery-accounts/:id/details', 'get'],
    ['/api/admin/delivery-accounts/:id/profile', 'patch'],
    ['/api/admin/delivery-accounts/:id', 'delete'],
    ['/api/admin/delivery-accounts/:id/status', 'patch'],
  ]) {
    assert.ok(registered.some((route) => route.path === path && route.methods[method]), `${method.toUpperCase()} ${path} is missing`);
  }
});

test('SMS OTP and one-time password-reset routes replace email OTP endpoints', () => {
  const routes = app._router.stack.filter((layer) => layer.route).map((layer) => ({ path: layer.route.path, methods: layer.route.methods }));
  for (const [path, method] of [['/api/auth/otp/send','post'], ['/api/auth/otp/verify','post'], ['/api/auth/password/reset','post']]) assert.ok(routes.some((r) => r.path === path && r.methods[method]), `${method.toUpperCase()} ${path} is missing`);
  assert.ok(!routes.some((r) => r.path.includes('email-otp') || r.path === '/api/auth/email/otp'));
});
