import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';
import { token } from '../src/auth.js';
import { Order, User } from '../src/models.js';

const supplierId = '507f1f77bcf86cd799439012';
const row = {
  _id: '507f1f77bcf86cd799439013', orderNo: 'SHIV-1', status: 'packing_assigned', totalPaise: 27000,
  supplier: { _id: supplierId, name: 'Ramesh' }, retailer: { name: 'Raju', phone: '9999999999' },
  items: [{ _id: '507f1f77bcf86cd799439014', name: 'Bhujia', packaging: '1 packet', quantity: 3, unitPricePaise: 9000, unitCostPaise: 7000 }],
};

test('supplier order list and bill show their amount but no selling price or profit; admin report is closed to them', async (t) => {
  t.mock.method(User, 'findById', async () => ({ _id: supplierId, name: 'Ramesh', role: 'supplier', accountStatus: 'active', approvalStatus: 'approved', sessionVersion: 0 }));
  const filters = [];
  t.mock.method(Order, 'find', (filter) => {
    filters.push(filter);
    return { select() { return this; }, populate() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => [structuredClone(row)] };
  });
  const headers = { Authorization: `Bearer ${token({ _id: { toString: () => supplierId }, role: 'supplier', sessionVersion: 0 })}` };
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const orders = await (await fetch(`${base}/api/orders`, { headers })).json();
    assert.equal(orders[0].supplierTotalPaise, 21000);
    const bill = await (await fetch(`${base}/api/supplier/report?supplierId=507f1f77bcf86cd799439099`, { headers })).json();
    assert.equal(bill.totals.amountPaise, 21000);
    assert.equal(String(filters.at(-1).supplier), supplierId);
    assert.equal(/unitPrice|"totalPaise"|revenue|profit|9999999999/i.test(JSON.stringify([orders, bill])), false);
    assert.equal((await fetch(`${base}/api/admin/supplier-report`, { headers })).status, 403);
  } finally {
    server.close();
  }
});
