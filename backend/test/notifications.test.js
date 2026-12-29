import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';
import { orderStatusLabel } from '../src/notifications.js';

test('dispatched orders are labelled Out for delivery in retailer notifications', () => {
  assert.equal(orderStatusLabel('dispatched'), 'Out for delivery');
  assert.equal(orderStatusLabel('assigned'), 'Delivery partner assigned');
  assert.equal(orderStatusLabel('delivered'), 'Order delivered');
});

test('Cashfree and notification lifecycle routes are registered', () => {
  const routes = app._router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({ path: layer.route.path, methods: layer.route.methods }));
  for (const [path, method] of [
    ['/api/notifications/token', 'put'],
    ['/api/notifications/token', 'delete'],
    ['/api/payments/cashfree/session', 'post'],
    ['/api/payments/cashfree/verify', 'post'],
    ['/api/orders/:id/dispatch', 'patch'],
    ['/api/orders/:id/status', 'patch'],
  ]) {
    assert.ok(routes.some((route) => route.path === path && route.methods[method]), `${method.toUpperCase()} ${path} is missing`);
  }
});

import { Notification, User } from '../src/models.js';
import { registerDevice, unregisterDevice, notifyRetailerOfOrderUpdate, notifyCashCollected, notifyPickupAgentOfReturn } from '../src/notifications.js';

test('customer registration moves shared phone and customer logout removes it', async t => {
  const calls=[];
  for (const method of ['updateOne','updateMany']) t.mock.method(User,method,async (filter,update)=>{
    calls.push({filter,update}); return {matchedCount:1};
  });
  await registerDevice('buyer','phone');
  await unregisterDevice('buyer','phone');
  assert.deepEqual(calls[0].filter,{_id:{$ne:'buyer'},fcmTokens:'phone'});
  for(const call of calls.slice(1)) assert.ok(call.filter.role.$in.includes('customer'));
  assert.equal(calls[1].update.$addToSet.fcmTokens,'phone');
  assert.equal(calls[2].update.$pull.fcmTokens,'phone');
});

test('logged-out customer, delivery and admin get durable account-specific updates',async t=>{
  const events=[];
  t.mock.method(User,'find',filter=>({select(){return this},lean:async()=>[{_id:filter._id||'admin',fcmTokens:[]}]}));
  t.mock.method(Notification,'create',async item=>{events.push(item)});
  const order={_id:'order',orderNo:'TEST',paymentMethod:'cod',retailer:{_id:'buyer'}};
  for(const status of ['confirmed','assigned','dispatched','delivered']) await notifyRetailerOfOrderUpdate(order,status);
  await notifyCashCollected(order);
  assert.equal(events.length,4);
  order.cashCollection={confirmed:true,amountPaise:12345};
  await notifyCashCollected(order);
  await notifyPickupAgentOfReturn('rider',order);
  assert.deepEqual(events.filter(x=>x.recipient==='buyer').map(x=>x.title),
    ['Order confirmed','Order dispatched','Out for delivery','Order delivered','Cash payment received']);
  assert.match(events[4].body,/123\.45/);
  assert.equal(events[5].recipient,'admin');
  assert.equal(events[6].recipient,'rider');
  assert.equal(events[6].audience,'delivery');
  assert.equal(new Set(events.map(x=>x.dedupeKey)).size,7);
});

test('customer dispatch sends one high priority push even on repeated event',async t=>{
  const {initializeApp,deleteApp}=await import('firebase-admin/app');
  const {getMessaging}=await import('firebase-admin/messaging');
  const firebase=initializeApp({projectId:'demo-notifications'});
  t.after(()=>deleteApp(firebase));
  const messages=[];
  t.mock.method(getMessaging(firebase),'sendEachForMulticast',async payload=>{
    messages.push(payload);
    return {responses:[{success:true}],successCount:1,failureCount:0};
  });
  t.mock.method(User,'find',filter=>{
    assert.equal(filter._id,'buyer');
    assert.equal(filter.role,undefined);
    return {select(){return this},lean:async()=>[{_id:'buyer',fcmTokens:['customer-device']}]};
  });
  const keys=new Set();
  t.mock.method(Notification,'create',async item=>{
    if(keys.has(item.dedupeKey)) throw Object.assign(new Error('duplicate'),{code:11000});
    keys.add(item.dedupeKey);
  });
  const order={_id:'order',orderNo:'TEST',retailer:'buyer'};
  await notifyRetailerOfOrderUpdate(order,'assigned');
  await notifyRetailerOfOrderUpdate(order,'assigned');
  assert.equal(messages.length,1);
  assert.deepEqual(messages[0].tokens,['customer-device']);
  assert.equal(messages[0].android.priority,'high');
  assert.equal(messages[0].android.notification.channelId,'order_updates');
  assert.equal(messages[0].data.status,'assigned');
});

import { parseServiceAccount, sendTestPush } from '../src/notifications.js';

test('Firebase key is read however the hosting panel stored it', () => {
  const key = { project_id: 'p', client_email: 'a@b', private_key: '-----BEGIN-----\nabc\n-----END-----\n' };
  const json = JSON.stringify(key);
  const forms = [
    json,
    JSON.stringify(key, null, 2),
    `'${json}'`,
    Buffer.from(json).toString('base64'),
    json.replaceAll('"', '\\"'),
    json.replaceAll('\\n', '\n'),
    json.replaceAll('\\n', '\\\\n'),
  ];
  for (const form of forms) assert.deepEqual(parseServiceAccount(form), key);
  assert.equal(parseServiceAccount(''), null);
  assert.throws(() => parseServiceAccount('{"private_key":"secret'), (e) => !e.message.includes('secret'));
  assert.throws(() => parseServiceAccount('{"project_info":{}}'), /not a service account/);
});

test('test push explains when the phone is not registered', async (t) => {
  t.mock.method(User, 'findById', () => ({ select() { return this; }, lean: async () => ({ _id: 'u', fcmTokens: [] }) }));
  assert.deepEqual(await sendTestPush('u'), { sent: 0, reason: 'no-device-registered' });
});

test('buyer is told when the order goes for packing', async (t) => {
  const events = [];
  t.mock.method(User, 'find', () => ({ select() { return this; }, lean: async () => [] }));
  t.mock.method(Notification, 'create', async (item) => { events.push(item); });
  await notifyRetailerOfOrderUpdate({ _id: 'o', orderNo: 'TEST', retailer: 'buyer' }, 'packing_assigned');
  assert.equal(events[0].title, 'Your order is being packed');
});
