// Run with Playwright and Chromium. All API requests use sample data only.
const { chromium } = require('playwright'),
  assert = require('assert/strict');
(async () => {
  const { app } = await import(__dirname + '/../src/app.js');
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    args: ['--disable-gpu'],
  });
  const server = app.listen(0, '127.0.0.1');
  await require('events').once(server, 'listening');
  const page = await browser.newPage({
    viewport: { width: 1360, height: 920 },
  });
  const host = 'http://127.0.0.1:' + server.address().port;
  const errors = [],
    writes = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => {
    console.log('ERROR', e.message);
    errors.push(e.message);
  });
  page.on('dialog', (d) => d.accept());
  const admin = { name: 'Ayan', role: 'admin', phone: '9000000000' },
    u = {
      _id: 'a'.repeat(24),
      name: 'Partner',
      role: 'delivery',
      phone: '9000000000',
      area: 'Tajpur',
      approvalStatus: 'approved',
      accountStatus: 'active',
    };
  const order = {
    _id: 'b'.repeat(24),
    orderNo: 'SHIV-2026-1002',
    status: 'confirmed',
    createdAt: Date.now(),
    retailer: { name: 'Sample buyer', role: 'customer',state:'Bihar',block:'Tajpur' },
    totalPaise: 10200,
    items: [{ name: 'Mixture', quantity: 2, unitPricePaise: 5100 }],
  };
  const prod = {
    _id: 'test',
    name: 'Tasty Mixture',
    mrpPaise: 4000,
    inStock: true,
    packaging: [{ name: 'Pack', pricePaise: 4000, units: 2 }],
  };
  const mock = {
    '/users/me': admin,
    '/auth/login': { token: 'dummy', user: admin },
    '/products/public': [{...prod,deals:{customer:{minPaise:8000,offPaise:2000}}}],
    '/products': { items: [prod] },
    '/admin/activity': {
      start: '2026-12-18',
      orders: 3,
      returns: 2,
      approvals: 4,
      days: [15000, 23000, 30000, 42000, 62000, 33200, 41000].map(
        (amount, i) => ({ _id: '2026-12-' + (18 + i), amount }),
      ),
    },
    '/admin/dashboard-summary': { productCount: 12, stockUnits: 450 },
    '/admin/finance-summary': { orderCount: 7, netCollectedPaise: 41000 },
    '/orders': { items: [order] },
    '/admin/delivery-accounts': [u],
    ['/admin/delivery-accounts/' + u._id + '/history']: {
      summary: { deliveries: 5, pickups: 2, pending: 1 },
      items: [{orderNo:order.orderNo,kind:'Delivery',status:'delivered',products:order.items}],
    },
    '/admin/accounts/pending': [u],
    '/admin/deletion-requests': { requests: [] },
    '/admin/buyers': {items:[{...u,role:'customer',rank:1,sales:10200,orders:1,completed:1}],summary:{count:1,sales:10200,orders:1,completed:1},page:1,size:20},
    ['/admin/buyers/'+u._id+'/orders']:{items:[{...order,items:[{...order.items[0],imageUrl:'https://res.cloudinary.com/test.jpg'}]}],page:1,more:false},
    '/admin/order-locations':[{state:'Bihar',block:'Tajpur'}],
    '/admin/retailers/list': { retailers: [] },
    '/admin/coupons': { coupons: [] },
    '/admin/expenses': { totals: [], items: [] },
    '/admin/finance/ledger': [],
    '/admin/reports/routes': { routes: [] },
    '/locations': { locations: [] },
    '/notifications': { items: [] },
    '/admin/refunds/records': { items: [] },
    '/admin/payments': { items: [] },
  };
  await page.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (url.pathname.startsWith('/api/')) {
      const p = url.pathname.slice(4);
      if (req.method() === 'OPTIONS')
        return r.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
          },
        });
      if (req.method() !== 'GET') writes.push([p, req.postData()]);
      return r.fulfill({
        json: mock[p] || {},
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    }
    if (url.origin !== host) return r.abort();
    await r.continue();
  });
  const hit = (sel) => page.locator(sel).first().click();
  const go = async (k) => {
    await page.evaluate((k) => (location.hash = k), k);
    await page.waitForSelector('nav a.active[href="#' + k + '"]', {state:"attached"});
    await page.waitForSelector('#view .panel');
    assert(
      !(await page.getByText('Unable to load', { exact: true }).count()),
      k,
    );
  };
  const checkWrite = async (end, expected) => {
    await page.waitForFunction(() => !document.querySelector('dialog').open);
    const [url, body] = writes.at(-1);
    assert(url.endsWith(end), url);
    if (expected) assert.deepEqual(JSON.parse(body), expected);
  };
  try {
    await page.goto(host + '/');
    await page.waitForSelector('.instant-tag',{state:'attached'});
    assert.match(await page.innerText('.instant-tag'),/25%/);
    await page.evaluate(()=>{
      const product=state.products[0];
      addCart(product,'Pack');
      addCart(product,'Pack');
    });
    assert.equal(await page.textContent('#cart-total'),'₹60');
    await hit('#auth-btn');
    await page.fill('#login-phone', '9000000000');
    await page.fill('#login-password', 'testonly');
    await hit('#login-submit');
    await page.waitForSelector('#view .chart');
    if (process.env.PREVIEW)
      await page.screenshot({ path: process.env.PREVIEW });
    await hit('[data-a=order]');
    await hit('[data-a=assign]');
    await hit('[data-a=choose]');
    await checkWrite('/dispatch');
    for (const k of [
      'orders',
      'returns',
      'products',
      'coupons',
      'approvals',
      'customers',
      'sellers',
      'delivery',
      'finance',
      'payments',
      'reports',
      'inbox',
      'settings',
    ]) {
      await go(k);
      console.log(k);
      if(k==='customers'||k==='sellers'){
        await hit('[data-a=buyerHistory]');
        await page.waitForSelector('dialog img.thumb');
        assert.match(await page.innerText('dialog'),/Mixture/);
        await hit('dialog [data-a=close]');
      }
      if(k==='orders'){
        assert.match(await page.innerText('#view'),/Block · Tajpur/);
        await page.selectOption('#filter select[name=block]','Tajpur');
        const req=page.waitForRequest(r=>r.url().includes('block=Tajpur'));
        await hit('#filter .primary');
        await req;
      }
      if (k === 'products') {
        await hit('[data-a=product][data-key=test]');
        await page.fill('#editProduct [name=customerMin]','200');
        await page.fill('#editProduct [name=customerOff]','50');
        await page.fill('#editProduct [name=retailerMin]','500');
        await page.fill('#editProduct [name=retailerOff]','100');
        await hit('#editProduct button.primary');
        await checkWrite('/products/test');
        assert.deepEqual(JSON.parse(writes.at(-1)[1]).deals,{customer:{minPaise:20000,offPaise:5000},retailer:{minPaise:50000,offPaise:10000}});
        assert.equal(
          JSON.parse(writes.at(-1)[1]).packaging[0].pricePaise,
          4000,
        );
      }
      if (k === 'delivery') {
        await hit('[data-a=person]');
        await hit('[data-a=history]');
        await page.waitForSelector('dialog table img.thumb');
        assert.match(await page.innerText('dialog'),/Mixture/);
        await page.fill('[name=d]', '10');
        await page.fill('[name=p]', '5');
        assert((await page.textContent('#estimate')).includes('₹60'));
        await hit('[data-a=close]');
      }
      if (k === 'finance') {
        await hit('[data-a=expense]');
        await page.fill('[name=amount]', '10.25');
        await hit('#recordExpense button.primary');
        await checkWrite('/expenses');
        assert.equal(JSON.parse(writes.at(-1)[1]).amountPaise, 1025);
      }
    }
    u.approvalStatus = 'pending';
    await go('approvals');
    await hit('[data-a=person]');
    await hit('[data-key=approve]');
    await checkWrite('/approve');
    await go('orders');
    order.status = 'delivered';
    order.paymentMethod = 'cod';
    order.cashCollection = { confirmed: true };
    for (const [status, key, path, expected] of [
      ['requested', 'accepted', '/return/review', { status: 'accepted' }],
      ['accepted', 'picked_up', '/return/status', { status: 'picked_up' }],
      ['picked_up', 'received', '/return/status', { status: 'received' }],
      ['received', 'paid', '/return/cash-confirm', { confirmed: true }],
    ]) {
      order.returnRequest = {
        status,
        pickupAgent: u._id,
        refundMethod: 'cash',
      };
      await page.reload();
      await hit('[data-a=order]');
      await hit('[data-key=' + key + ']');
      await checkWrite(path, expected);
    }
    order.returnRequest.refundMethod = 'online';
    await page.reload();
    await hit('[data-a=order]');
    assert.equal(await page.locator('[data-key=paid]').count(), 0);
    await hit('[data-a=close]');
    await go('coupons');
    await hit('[data-a=coupon]');
    await page.fill('[name=name]', 'Test');
    await page.fill('[name=code]', 'TEST');
    await page.fill('[name=amount]', '5');
    await hit('#editCode button.primary');
    await checkWrite('/admin/coupons');
    assert.equal(JSON.parse(writes.at(-1)[1]).discountPaise, 500);
    await go('settings');
    await hit('#support button.primary');
    await checkWrite('/support-contact');
    await page.setViewportSize({ width: 375, height: 820 });
    for (const k of [
      'home',
      'customers',
      'sellers',
      'finance',
      'products',
      'orders',
      'settings',
      'delivery',
      'approvals',
      'reports',
    ]) {
      await go(k);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        k + ' overflow',
      );
    }
    mock['/users/me'] = { role: 'customer' };
    await page.goto(host + '/admin.html');
    await page.waitForURL('**/account.html');
    assert.equal(errors.length, 0);
    console.log('PASS');
  } catch (err) {
    console.error(
      err.message,
      (await page.locator('body').innerText()).slice(-400),
    );
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
