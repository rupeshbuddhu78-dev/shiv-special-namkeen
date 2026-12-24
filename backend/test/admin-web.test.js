import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { Product, Coupon, User, Order, FinancialTransaction } from '../src/models.js';
import { token } from '../src/auth.js';
import { expenseInput } from '../src/admin-web.js';
const entry = {
  category: 'Delivery commission',
  date: '2025-03-31',
  amountPaise: 1550,
  key: 'b104ca76-2652-47c3-9bc7-ab3482737b52',
};
const Expense = mongoose.model('BusinessExpense');
async function setup(t) {
  const user = {
    _id: 'a'.repeat(24),
    role: 'admin',
    sessionVersion: 0,
    approvalStatus: 'approved',
  };
  t.mock.method(User, 'findById', async () => user);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return (path, method = 'GET', body, role = 'admin') => {
    user.role = role;
    return fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token(user),
      },
      body: JSON.stringify(body),
    });
  };
}
test('expense validation keeps integer paise and rejects fake dates or audit metadata', () => {
  assert.equal(expenseInput.parse(entry).amountPaise, 1550);
  for (const data of [
    { amountPaise: -1 },
    { amountPaise: 1.5 },
    { date: '2025-02-29' },
    { voidedAt: new Date() },
    { category: 'Unknown' },
  ]) {
    assert.equal(expenseInput.safeParse({ ...entry, ...data }).success, false);
  }
});
test('customer, retailer and delivery sessions cannot access admin reports or expenses', async (t) => {
  const request = await setup(t);
  for (const role of ['retailer', 'customer', 'delivery']) {
    for (const [url, method] of [
      ['activity', 'GET'],
      ['expenses', 'GET'],
      ['expenses', 'POST'],
      ['expenses/abc/void', 'PATCH'],
    ]) {
      assert.equal(
        (
          await request(
            'admin/' + url,
            method,
            method === 'GET' ? undefined : entry,
            role,
          )
        ).status,
        403,
      );
    }
  }
});
test('expense author, duplicate, range totals and void audit', async (t) => {
  const request = await setup(t);
  let stored;
  t.mock.method(Expense, 'create', async (row) => {
    if (stored) throw Object.assign(Error('duplicate'), { code: 11000 });
    stored = row;
  });
  assert.equal((await request('admin/expenses', 'POST', entry)).status, 201);
  assert.equal(stored.recordedBy, 'a'.repeat(24));
  assert.equal((await request('admin/expenses', 'POST', entry)).status, 409);
  assert.equal(
    (await request('admin/expenses?from=2025-03-31&to=2025-03-01')).status,
    400,
  );
  t.mock.method(Expense, 'aggregate', async (pipeline) => {
    assert.deepEqual(pipeline[0].$match.date, {
      $gte: '2025-03-01',
      $lte: '2025-03-31',
    });
    assert.equal(pipeline[2].$facet.totals[0].$match.voidedAt, null);
    return [
      { items: [stored], totals: [{ _id: entry.category, amount: 1550 }] },
    ];
  });
  const response = await request(
    'admin/expenses?from=2025-03-01&to=2025-03-31',
  );
  assert.equal((await response.json()).totals[0].amount, 1550);
  t.mock.method(Expense, 'updateOne', async (filter, op) => {
    assert.equal(filter.voidedAt, null);
    assert.equal(op.$set.voidedBy, stored.recordedBy);
    return { modifiedCount: 1 };
  });
  assert.equal(
    (await request('admin/expenses/' + 'b'.repeat(24) + '/void', 'PATCH'))
      .status,
    200,
  );
});
test('activity uses seven IST days and only recorded collections', async (t) => {
  const request = await setup(t);
  t.mock.method(User, 'countDocuments', async () => 2);
  t.mock.method(Order, 'countDocuments', async () => 5);
  t.mock.method(FinancialTransaction, 'aggregate', async (p) => {
    const f = p[0].$match;
    assert.equal(f.occurredAt.$lt - f.occurredAt.$gte, 7 * 86400000);
    assert.deepEqual(f.transactionType.$in, [
      'online_payment_received',
      'cod_payment_collected',
    ]);
    return [];
  });
  const res = await request('admin/activity');
  assert.equal((await res.json()).approvals, 2);
});
test('admin cannot cancel a completed order from a stale dashboard action', async (t) => {
  const request = await setup(t);
  assert.equal(
    (
      await request('orders/' + 'c'.repeat(24) + '/status', 'PATCH', {
        status: 'cancelled',
        expectedStatus: 'delivered',
      })
    ).status,
    409,
  );
  assert.equal((await request('orders?scope=all&stage=bad')).status, 400);
});

test('buyer reports require an admin, narrow roles and literal search', async (t) => {
  const request = await setup(t);
  const path = 'admin/buyers?role=customer&search=a.*&period=month';
  assert.equal((await request(path, 'GET', undefined, 'retailer')).status, 403);
  assert.equal((await request('admin/buyers?role=admin')).status, 400);
  assert.equal((await request('admin/buyers?role=customer&page=-1')).status, 400);
  assert.equal((await request('admin/buyers/bad/orders?role=customer')).status, 400);
  let pipeline;
  t.mock.method(User, 'aggregate', (p) => {
    pipeline = p;
    return { allowDiskUse: async () => [{ items: [{ name: 'a.*' }], totals: [{ count: 1 }] }] };
  });
  const data = await (await request(path)).json();
  assert.equal(data.items[0].rank, 1);
  const filter = pipeline[0].$match;
  assert.equal(filter.role, 'customer');
  assert.equal(filter.$or[0].name.test('abc'), false);
  assert.equal(pipeline[1].$project.passwordHash, undefined);
  assert.ok(pipeline[2].$lookup.pipeline[0].$match.createdAt.$gte instanceof Date);
});
test('buyer history scopes by role, prefers order photos and strips product lookups', async (t) => {
  const request = await setup(t),
    id = 'b'.repeat(24);
  let buyerFilter, orderFilter;
  t.mock.method(User, 'findOne', (filter) => {
    buyerFilter = filter;
    return { lean: async () => ({ _id: id }) };
  });
  t.mock.method(Order, 'find', (filter) => {
    orderFilter = filter;
    return {
      sort() {
        return this;
      },
      skip() {
        return this;
      },
      limit() {
        return this;
      },
      populate() {
        return this;
      },
      lean: async () => [
        { items: [{ imageUrls: ['old'], product: { imageUrl: 'new' } }, { product: { imageUrl: 'new' } }] },
      ],
    };
  });
  const path = 'admin/buyers/' + id + '/orders?role=retailer';
  assert.equal((await request(path, 'GET', undefined, 'customer')).status, 403);
  const result = await (await request(path)).json();
  assert.deepEqual(buyerFilter, { _id: id, role: 'retailer' });
  assert.deepEqual(orderFilter, { retailer: id });
  assert.deepEqual(result.items[0].items, [{ imageUrl: 'old' }, { imageUrl: 'new' }]);
});

test('offer quotes combine packs once per product, use session role and reprice before writes',async t=>{
  const call=await setup(t);
  const productId='b'.repeat(24);
  const product = new Product({_id:productId, name:'Mix',audience:'both',inStock:true,stockUnits:60,
    packaging:[{name:'Small',pricePaise:5000,units:1},{name:'Big',pricePaise:10000,units:2}],
    deals:{customer:{minPaise:15000,offPaise:1500},retailer:{minPaise:10000,offPaise:2500}}});
  t.mock.method(Product,'find',async()=>[product]);
  const stock=t.mock.method(Product,'updateOne',async()=>({modifiedCount:1}));
  const save=t.mock.method(Order,'create',async row=>({toObject:()=>row}));
  t.mock.method(Coupon,'findOne',async()=>({discountPaise:500,minOrderPaise:12000}));
  const small={productId,packaging:'Small',quantity:1};
  const big={productId,packaging:'Big',quantity:1};
  const body={role:'retailer',discountPaise:999999,totalPaise:1,paymentMethod:'upi',items:[small,big]};
  const quote=async(role,extras={})=>(await call('orders/quote','POST',{...body,...extras},role)).json();
  assert.equal((await quote('customer',{items:[big]})).totalPaise,10000);
  assert.equal((await quote('customer')).totalPaise,13500);
  assert.equal((await quote('retailer')).totalPaise,12500);
  assert.equal((await quote('customer',{items:[big,big,small]})).totalPaise,23500);
  assert.equal((await quote('customer',{couponCode:'HELLO'})).totalPaise,13000);
  assert.equal((await call('orders','POST',{...body,expectedTotalPaise:1},'customer')).status,409);
  assert.equal(stock.mock.callCount(),0);
  assert.equal(save.mock.callCount(),0);
  const placed=await call('orders','POST',{...body,expectedTotalPaise:13500},'customer');
  assert.equal(placed.status,201);
  assert.equal(save.mock.calls[0].arguments[0].totalPaise,13500);
  assert.equal(save.mock.calls[0].arguments[0].productDiscountPaise,1500);
  assert.equal(stock.mock.callCount(),1);
});

test('order geography is restricted to admins and applied before paging', async t=>{
  const call=await setup(t);
  assert.equal((await call('admin/order-locations','GET',undefined,'customer')).status,403);
  const ids=['b'.repeat(24)];
  let terms,query;
  t.mock.method(User,'distinct',async(_,filter)=>{terms=filter;return ids});
  t.mock.method(Order,'find',filter=>{
    query=filter;
    return {populate(){return this},sort(){return this},limit(){return this},lean:async()=>[]};
  });
  const resp=await call('orders?state=Bihar&block=Tajpur&city=Patna&limit=25&scope=all');
  assert.equal(resp.status,200);
  assert.equal(terms.state,'Bihar');
  assert.equal(terms.block,'Tajpur');
  assert.equal(terms.city,'Patna');
  assert.deepEqual(query.retailer,{$in:ids});
});

test('blank rules disable offers, invalid thresholds and discounts are rejected',async()=>{
 const {productDeals,productSavings}=await import('../src/product-deals.js');
 const noOffer={customer:null,retailer:null};
 assert.deepEqual(productDeals.parse(noOffer),noOffer);
 for(const offPaise of [0,-2,4.5,100,101]){
  assert.equal(productDeals.safeParse({customer:{minPaise:100,offPaise},retailer:null}).success,false);
 }
 const deal={customer:{minPaise:100,offPaise:30}};
 assert.equal(productSavings([{_id:'a',deals:deal},{_id:'b',deals:deal}],
  [{product:'a',unitPricePaise:80,quantity:1},{product:'b',unitPricePaise:80,quantity:1}],'customer'),0);
});
