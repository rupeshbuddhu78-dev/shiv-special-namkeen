import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { app } from '../src/app.js';
import { User } from '../src/models.js';
import { token } from '../src/auth.js';

const makeUser = (role) => ({
  _id: { toString: () => `test-${role}-id` },
  name: 'Test Account',
  phone: '9876543210',
  role,
  sessionVersion: 0,
  accountStatus: 'active',
  approvalStatus: 'pending',
  deletionRequest: null,
  async save() {},
});

test('seller and delivery users can submit one deletion request; repeated or admin submissions are rejected', async (t) => {
  const users = new Map([
    ['test-retailer-id', makeUser('retailer')],
    ['test-delivery-id', makeUser('delivery')],
    ['test-admin-id', makeUser('admin')],
  ]);
  const originalFindById = User.findById;
  User.findById = async (id) => users.get(String(id)) || null;
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(async () => {
    User.findById = originalFindById;
    server.close();
    await once(server, 'close');
  });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/api/users/deletion-request`;
  const send = async (user) => fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token(user)}` },
  });

  for (const role of ['retailer', 'delivery']) {
    const user = users.get(`test-${role}-id`);
    const response = await send(user);
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.deletionRequest.status, 'pending');
    assert.ok(body.deletionRequest.requestedAt);
    assert.equal(user.deletionRequest.status, 'pending');
    assert.equal((await send(user)).status, 409);
  }

  assert.equal((await send(users.get('test-admin-id'))).status, 403);
});
