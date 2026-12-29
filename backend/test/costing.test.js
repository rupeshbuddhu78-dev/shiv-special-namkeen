import test from 'node:test';
import assert from 'node:assert/strict';
import { packCostPaise, packMrpPaise, mergePackRates, stripCosts, supplierOrderView, lineRevenues, buildSupplierReport } from '../src/costing.js';

const order = (over = {}) => ({
  _id: 'o1', orderNo: 'SHIV-1', status: 'packing_assigned', totalPaise: 27000, productDiscountPaise: 3000, createdAt: '2026-12-01',
  supplier: { _id: 's1', name: 'Ramesh' },
  retailer: { name: 'Raju', phone: '9999999999', address: 'Secret street', area: 'Tajpur' },
  items: [
    { _id: 'a', product: 'p1', name: 'Bhujia', packaging: '1 packet', quantity: 2, unitPricePaise: 10000, unitCostPaise: 7000 },
    { _id: 'b', product: 'p2', name: 'Mixture', packaging: '1 bag', quantity: 1, unitPricePaise: 10000, unitCostPaise: 6000 },
  ],
  ...over,
});

test('pack rate falls back to wholesale only for a single-pack product', () => {
  const one = { costPaise: undefined, name: 'a' };
  assert.equal(packCostPaise({ wholesalePricePaise: 800, packaging: [one] }, one), 800);
  assert.equal(packCostPaise({ wholesalePricePaise: 800, packaging: [one, {}] }, one), null);
  assert.equal(packCostPaise({ wholesalePricePaise: 800, packaging: [one, {}] }, { costPaise: 500 }), 500);
  assert.equal(packCostPaise({ wholesalePricePaise: 0, packaging: [one] }, one), null);
});

test('120 with 20 off exposes the cut price only when it is higher than the selling price', () => {
  assert.equal(packMrpPaise({ packaging: [{}] }, { mrpPaise: 12000, pricePaise: 10000 }), 12000);
  assert.equal(packMrpPaise({ packaging: [{}] }, { mrpPaise: 10000, pricePaise: 10000 }), null);
  assert.equal(packMrpPaise({ mrpPaise: 15000, packaging: [{}] }, { pricePaise: 10000 }), 15000);
  assert.equal(packMrpPaise({ mrpPaise: 15000, packaging: [{}, {}] }, { pricePaise: 10000 }), null);
});

test('an older app editing a product keeps the saved rate and discount; zero clears them', () => {
  const saved = [{ name: 'bag', pricePaise: 10000, mrpPaise: 12000, costPaise: 7000 }];
  assert.deepEqual(mergePackRates(saved, [{ name: 'bag', pricePaise: 10000 }])[0], { name: 'bag', pricePaise: 10000, mrpPaise: 12000, costPaise: 7000 });
  assert.deepEqual(mergePackRates(saved, [{ name: 'bag', pricePaise: 13000 }])[0], { name: 'bag', pricePaise: 13000, costPaise: 7000 });
  assert.deepEqual(mergePackRates(saved, [{ name: 'bag', pricePaise: 10000, mrpPaise: 0, costPaise: 0 }])[0], { name: 'bag', pricePaise: 10000 });
});

test('cost fields never reach a non-admin response', () => {
  const clean = stripCosts({ items: [{ unitCostPaise: 7000, name: 'x' }], packaging: [{ costPaise: 1, pricePaise: 2 }], wholesalePricePaise: 9 });
  assert.deepEqual(clean, { items: [{ name: 'x' }], packaging: [{ pricePaise: 2 }] });
  assert.equal(stripCosts(null), null);
  const same = { ok: true };
  assert.equal(stripCosts(same), same);
});

test('supplier sees packs and their own amount, not selling price, profit or buyer contact', () => {
  const view = supplierOrderView(order());
  assert.equal(view.supplierTotalPaise, 20000);
  assert.equal(view.items[0].supplierAmountPaise, 14000);
  const text = JSON.stringify(view);
  for (const secret of ['totalPaise', 'unitPricePaise', 'DiscountPaise', 'profit', '9999999999', 'Secret street']) {
    assert.equal(text.includes(`${secret}`), false, secret);
  }
  assert.equal(supplierOrderView(order({ status: 'cancelled' })).supplierTotalPaise, 0);
});

test('line revenue adds up to exactly what the buyer paid', () => {
  assert.deepEqual(lineRevenues(order()), [18000, 9000]);
  const odd = lineRevenues(order({ totalPaise: 10001 }));
  assert.equal(odd.reduce((a, b) => a + b, 0), 10001);
  assert.deepEqual(lineRevenues(order({ returnRequest: { status: 'refunded', refundAmountPaise: 27000 } })), [0, 0]);
});

test('admin report has cost and profit; the supplier version has neither revenue nor profit', () => {
  const rows = [order(), order({ _id: 'o2', status: 'delivered' }), order({ _id: 'o3', status: 'cancelled' })];
  const admin = buildSupplierReport(rows, { includeProfit: true });
  assert.equal(admin.totals.orders, 2);
  assert.equal(admin.totals.packs, 6);
  assert.equal(admin.totals.amountPaise, 40000);
  assert.equal(admin.totals.revenuePaise, 54000);
  assert.equal(admin.totals.profitPaise, 14000);
  assert.equal(admin.suppliers[0].items.find((i) => i.name === 'Bhujia').packs, 4);
  // Through the same filter every supplier response passes.
  const own = stripCosts(buildSupplierReport(rows));
  assert.equal(own.totals.amountPaise, 40000);
  assert.equal(own.suppliers[0].orderRows[0].amountPaise, 20000);
  assert.equal(/revenue|profit/i.test(JSON.stringify(own)), false);
});

test('a line without a rate is flagged and never counted as profit', () => {
  const o = order();
  delete o.items[1].unitCostPaise;
  const { totals } = buildSupplierReport([o], { includeProfit: true });
  assert.equal(totals.missingRateLines, 1);
  assert.equal(totals.amountPaise, 14000);
  assert.equal(totals.profitPaise, 4000);
});
