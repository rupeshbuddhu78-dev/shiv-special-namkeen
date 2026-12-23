import test from 'node:test';
import assert from 'node:assert/strict';
import {partnerRows,partnerReport} from '../src/partner-report.js';
const at='2026-12-21T18:30:00Z';
const order={orderNo:'a',status:'delivered',paymentMethod:'cod',deliveryAgent:'d',deliveredAt:at,
  cashCollection:{confirmed:true,confirmedBy:'d',confirmedAt:at,amountPaise:12000},
  statusHistory:[{status:'assigned',partner:'old',at:'2026-12-20T11:00:00Z'},{status:'assigned',partner:'d',at:'2026-12-20T12:00:00Z'}],
  returnRequest:{pickupAgent:'p',status:'received',pickupAt:'2026-12-23T00:00:00Z'}};
test('credit independent pickup and delivery partners',()=>{
 assert.equal(partnerRows(order,'p')[0].kind,'Pickup');
 assert.equal(partnerRows(order,'p')[0].codPaise,0);
 assert.equal(partnerRows(order,'d')[0].codPaise,12000);
 assert.equal(partnerRows(order,'x').length,0);
 assert.equal(partnerRows({...order,deliveryAgent:'p'},'p').length,2);
});
test('IST midnight counts completion and cash on the next day',()=>{
 assert.equal(partnerRows(order,'d','2026-12-21','2026-12-21').length,0);
 assert.equal(partnerRows(order,'d','2026-12-22','2026-12-22')[0].completed,true);
 assert.equal(partnerRows(order,'d','','2026-12-20')[0].codPaise,0);
});
test('previous partner gets no completion or cash',()=>{
 const [r]=partnerRows(order,'old');
 assert.equal(r.status,'reassigned');
 assert.equal(r.completed,false);
 assert.equal(r.codPaise,0);
 assert.equal(r.pending,false);
});
test('open pickup and cancelled delivery',()=>{
 assert.equal(partnerRows({...order,returnRequest:{pickupAgent:'p',status:'accepted'}},'p')[0].pending,true);
 assert.equal(partnerRows({...order,status:'cancelled',deliveredAt:null},'d')[0].pending,false);
});
test('invalid dates and pages rejected before querying',async()=>{
 for(const query of [{from:'2026-02-30'},{page:'0'},{from:'2026-02-01',to:'2026-01-01'}]){
  await partnerReport({params:{id:'a'.repeat(24)},query},{status(n){assert.equal(n,400);return {json(){}}}});
 }
});

test('returning to the original partner preserves both assignments without double credit',()=>{
 const rows=partnerRows({...order,deliveryAgent:'old',statusHistory:[...order.statusHistory,
   {status:'assigned',partner:'old',at:'2026-12-21T10:00:00Z'}]},'old');
 assert.equal(rows.length,2);
 assert.equal(rows.filter(x=>x.completed).length,1);
 assert.equal(rows[0].status,'reassigned');
});
