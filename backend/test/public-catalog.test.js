import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';
import { Product } from '../src/models.js';

test('guest storefront includes legacy products without an audience field', async () => {
  const originalFind = Product.find;
  let captured;
  Product.find = (filter) => {
    captured = filter;
    return { select: () => ({ sort: () => ({ lean: async () => [{ name: 'Mixture', _id: 'legacy-1' }] }) }) };
  };
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/products/public`);
    assert.equal(response.status, 200);
    const rows = await response.json();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, 'Mixture');
    assert.equal(captured.active, true);
    assert.deepEqual(captured.$or, [{ audience: 'customer' }, { audience: null }]);
  } finally {
    server.close();
    Product.find = originalFind;
  }
});
