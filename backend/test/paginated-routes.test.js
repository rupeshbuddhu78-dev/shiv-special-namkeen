import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { User, Order } from '../src/models.js';
import { token } from '../src/auth.js';

async function withServer(run) {
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function findStub(rows, capture) {
  return (filter) => {
    capture.filter = filter;
    const query = {
      populate() { return this; },
      sort(value) { capture.sort = value; return this; },
      limit(value) { capture.limit = value; return this; },
      async lean() { return rows; },
    };
    return query;
  };
}

test('GET /api/orders pages retailer data without escaping retailer scope', async () => {
  const retailerId = new mongoose.Types.ObjectId();
  const originalFindById = User.findById;
  const originalFind = Order.find;
  const captured = {};
  User.findById = async () => ({ _id: retailerId, role: 'retailer', sessionVersion: 0, accountStatus: 'active', approvalStatus: 'approved' });
  Order.find = findStub(Array.from({ length: 11 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
  })), captured);
  try {
    await withServer(async (base) => {
      const response = await fetch(`${base}/api/orders?paged=1&limit=10`, {
        headers: { Authorization: `Bearer ${token({ _id: retailerId, role: 'retailer', sessionVersion: 0 })}` },
      });
      assert.equal(response.status, 200);
      const page = await response.json();
      assert.equal(page.items.length, 10);
      assert.equal(page.hasMore, true);
      assert.equal(typeof page.nextCursor, 'string');
      assert.equal(String(captured.filter.retailer), retailerId.toString());
      assert.deepEqual(captured.sort, { createdAt: -1, _id: -1 });
      assert.equal(captured.limit, 11);

      const nextResponse = await fetch(`${base}/api/orders?paged=1&limit=10&cursor=${encodeURIComponent(page.nextCursor)}`, {
        headers: { Authorization: `Bearer ${token({ _id: retailerId, role: 'retailer', sessionVersion: 0 })}` },
      });
      assert.equal(nextResponse.status, 200);
      assert.equal(String(captured.filter.$and[0].retailer), retailerId.toString());
      assert.ok(captured.filter.$and[1].$or);
    });
  } finally {
    User.findById = originalFindById;
    Order.find = originalFind;
  }
});

test('GET /api/orders keeps delivery assignment/return-pickup role filters inside the cursor query', async () => {
  const deliveryId = new mongoose.Types.ObjectId();
  const originalFindById = User.findById;
  const originalFind = Order.find;
  const captured = {};
  User.findById = async () => ({ _id: deliveryId, role: 'delivery', sessionVersion: 0, accountStatus: 'active', approvalStatus: 'approved' });
  Order.find = findStub(Array.from({ length: 11 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
  })), captured);
  try {
    await withServer(async (base) => {
      const response = await fetch(`${base}/api/orders?paged=1`, {
        headers: { Authorization: `Bearer ${token({ _id: deliveryId, role: 'delivery', sessionVersion: 0 })}` },
      });
      assert.equal(response.status, 200);
      const page = await response.json();
      assert.equal(page.items.length, 10);
      assert.equal(page.hasMore, true);
      assert.equal(captured.limit, 11);
      assert.equal(captured.filter.$or[0].deliveryAgent.toString(), deliveryId.toString());
      assert.equal(captured.filter.$or[1]['returnRequest.pickupAgent'].toString(), deliveryId.toString());
      assert.deepEqual(captured.sort, { createdAt: -1, _id: -1 });

      const nextResponse = await fetch(`${base}/api/orders?paged=1&cursor=${encodeURIComponent(page.nextCursor)}`, {
        headers: { Authorization: `Bearer ${token({ _id: deliveryId, role: 'delivery', sessionVersion: 0 })}` },
      });
      assert.equal(nextResponse.status, 200);
      assert.equal(String(captured.filter.$and[0].$or[0].deliveryAgent), deliveryId.toString());
      assert.equal(String(captured.filter.$and[0].$or[1]['returnRequest.pickupAgent']), deliveryId.toString());
    });
  } finally {
    User.findById = originalFindById;
    Order.find = originalFind;
  }
});

test('invalid order cursor is rejected before a database query', async () => {
  const adminId = new mongoose.Types.ObjectId();
  const originalFindById = User.findById;
  const originalFind = Order.find;
  let queried = false;
  User.findById = async () => ({ _id: adminId, role: 'admin', sessionVersion: 0, accountStatus: 'active' });
  Order.find = () => { queried = true; throw new Error('should not query'); };
  try {
    await withServer(async (base) => {
      const response = await fetch(`${base}/api/orders?paged=1&cursor=bad`, {
        headers: { Authorization: `Bearer ${token({ _id: adminId, role: 'admin', sessionVersion: 0 })}` },
      });
      assert.equal(response.status, 400);
      assert.equal(queried, false);
    });
  } finally {
    User.findById = originalFindById;
    Order.find = originalFind;
  }
});
