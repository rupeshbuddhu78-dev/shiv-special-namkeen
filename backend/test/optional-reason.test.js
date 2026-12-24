import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { app } from '../src/app.js';
import { User, Order, Notification } from '../src/models.js';
import { token } from '../src/auth.js';

for (const role of ['customer', 'retailer']) {
  test(role + ' can request a return without a reason, subject to eligibility', async t => {
    const account = { _id:'507f191e810c19729de860ea', role, approvalStatus:'approved',
      accountStatus:'active', sessionVersion:0 };
    t.mock.method(User,'findById',async()=>account);
    t.mock.method(User,'find',()=>({select:()=>({lean:async()=>[]})}));
    t.mock.method(Notification,'create',async()=>({}));
    const order = {_id:'507f191e810c19729de860eb', status:'delivered', paymentMethod:'cod',
      deliveredAt:new Date(), totalPaise:5200, save:async()=>{}};
    t.mock.method(Order,'findOne',async query=>{
      assert.equal(query.retailer,account._id);
      assert.equal(query.status,'delivered');
      return order;
    });
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await once(server,'listening');
    const send=body=>fetch('http://127.0.0.1:'+server.address().port+'/api/orders/'+order._id+'/return',{
      method:'POST',headers:{Authorization:'Bearer '+token(account),'Content-Type':'application/json'},
      body:JSON.stringify(body)});
    for(const body of [{},{reason:'   '},{reason:null},{reason:'x'}]){
      delete order.returnRequest;
      const response=await send(body);
      assert.equal(response.status,201,await response.text());
      assert.equal(order.returnRequest.reason,body.reason?.trim() || '');
      assert.equal(order.returnRequest.refundMethod,'cash');
    }
    assert.equal((await send({})).status,409);
    delete order.returnRequest;
    assert.equal((await send({reason:'a'.repeat(501)})).status,400);
    order.items=[{nonRefundable:true}];
    assert.equal((await send({})).status,403);
  });
}
