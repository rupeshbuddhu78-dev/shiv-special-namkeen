import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { User, Order, Notification } from '../src/models.js';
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

test('delivery dashboard uses ObjectIds and counts only the assigned partner’s deliveries', async t => {
  const id = new mongoose.Types.ObjectId();
  const user = { _id:id, role:'delivery', sessionVersion:0, accountStatus:'active', approvalStatus:'approved' };
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(Order, 'aggregate', async ([{ $match }]) => {
    assert.ok($match.deliveryAgent instanceof mongoose.Types.ObjectId);
    assert.ok(id.equals($match.deliveryAgent));
    return [{_id:'assigned',count:1},{_id:'delivered',count:2}];
  });
  t.mock.method(Order, 'countDocuments', async filter => {
    assert.ok(id.equals(filter['returnRequest.pickupAgent']));
    return 3;
  });
  await withServer(async base => {
    const res = await fetch(base+'/api/orders/summary',{headers:{Authorization:'Bearer '+token(user)}});
    assert.equal(res.status,200);
    const data = await res.json();
    assert.equal(data.activeCount,1);
    assert.equal(data.deliveredCount,2);
    assert.equal(data.returnsCount,3);
    assert.equal(data.totalCount,3);
  });
});

test('dispatch edits check the prior partner and notify only the replacement delivery account', async t => {
  const id = () => new mongoose.Types.ObjectId();
  const admin = {_id:id(),role:'admin',sessionVersion:0,accountStatus:'active',approvalStatus:'approved'};
  const next = {_id:id(),name:'Partner B'};
  const prior = id(), order = {_id:id(),orderNo:'TEST',retailer:null};
  const targets = [];
  t.mock.method(User, 'findById', async () => admin);
  t.mock.method(User, 'findOne', () => next);
  t.mock.method(User, 'find', () => ({select(){return this},lean:async()=>[]}));
  t.mock.method(Notification, 'create', async record => {
    assert.equal(record.type, 'delivery_assigned');
    targets.push(String(record.recipient));
  });
  let current=String(prior);
  t.mock.method(Order, 'findOneAndUpdate', (filter,update) => ({
    populate: async () => {
      assert.ok(!filter.status.$in.includes('delivered'));
      assert.ok(!filter.status.$in.includes('cancelled'));
      if (filter.deliveryAgent.$eq !== current) return null;
      current=String(update.$set.deliveryAgent);
      assert.equal(current,String(update.$push.statusHistory.partner));
      return order;
    }
  }));
  await withServer(async base=>{
    const send=()=>fetch(base+'/api/orders/'+order._id+'/dispatch',{method:'PATCH',
      headers:{Authorization:'Bearer '+token(admin),'Content-Type':'application/json'},
      body:JSON.stringify({deliveryAgentId:next._id,previousAgentId:prior})});
    assert.equal((await send()).status,200);
    assert.equal((await send()).status,409);
    assert.deepEqual(targets,[String(next._id)]);
  });
});

test('admin return badge includes pending requests across dates and excludes closed returns', async t => {
  const user = { _id:new mongoose.Types.ObjectId(), role:'admin', sessionVersion:0, accountStatus:'active' };
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(Order, 'aggregate', async () => [{ returnsCount: 4 }]);
  t.mock.method(Order, 'countDocuments', async filter => {
    assert.deepEqual(filter, { status:'delivered', 'returnRequest.status': {
      $in:['requested','accepted','picked_up','received','refund_pending'],
    } });
    return 1;
  });
  await withServer(async base => {
    const res = await fetch(base+'/api/orders/summary?date=2026-12-23',{headers:{Authorization:'Bearer '+token(user)}});
    assert.equal(res.status,200);
    assert.equal((await res.json()).openReturnsCount,1);
  });
});
