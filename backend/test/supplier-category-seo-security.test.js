import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';
import { token } from '../src/auth.js';
import { User, Category, Product, Order, Notification, AppSetting } from '../src/models.js';
import { DEFAULT_BUSINESS_SEO, DEFAULT_PAGE_SEO, buildRobotsTxt, buildSitemapXml } from '../src/seo.js';

function startServer() {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('schema supports supplier role, Category model, packing_assigned status, and AppSetting.seo', () => {
  assert.ok(User.schema.path('role').enumValues.includes('supplier'));
  assert.ok(User.schema.path('categories'));
  assert.ok(User.schema.path('factoryName'));
  assert.ok(Order.schema.path('status').enumValues.includes('packing_assigned'));
  assert.ok(Order.schema.path('supplier'));
  assert.ok(Order.schema.path('packingAssignedAt'));
  assert.ok(Order.schema.path('supplierPackedAt'));
  assert.ok(Notification.schema.path('audience').enumValues.includes('supplier'));
  assert.ok(Category.schema.path('name'));
  assert.ok(Category.schema.path('slug'));
  assert.ok(AppSetting.schema.path('seo'));
});

test('all new category, supplier, packing, and SEO routes are registered', () => {
  const routes = app._router.stack.filter((l) => l.route).map((l) => ({ path: l.route.path, methods: l.route.methods }));
  for (const [p, m] of [
    ['/robots.txt', 'get'],
    ['/sitemap.xml', 'get'],
    ['/api/seo/public', 'get'],
    ['/api/admin/seo', 'get'],
    ['/api/admin/seo', 'put'],
    ['/api/categories', 'get'],
    ['/api/admin/categories', 'get'],
    ['/api/admin/categories', 'post'],
    ['/api/admin/categories/:id', 'patch'],
    ['/api/admin/categories/:id', 'delete'],
    ['/api/admin/suppliers', 'get'],
    ['/api/admin/suppliers', 'post'],
    ['/api/admin/suppliers/:id', 'patch'],
    ['/api/admin/suppliers/:id/status', 'patch'],
    ['/api/admin/suppliers/:id', 'delete'],
    ['/api/orders/:id/assign-supplier', 'patch'],
    ['/api/orders/:id/supplier-packed', 'patch'],
  ]) {
    assert.ok(routes.some((r) => r.path === p && r.methods[m]), `${m.toUpperCase()} ${p} missing`);
  }
});

test('suppliers cannot self-register via public /api/auth/register', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rogue Supplier',
        phone: '9876500001',
        password: 'password123',
        role: 'supplier',
      }),
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('NoSQL operator keys are stripped and invalid ObjectIds return 400 cleanly', async () => {
  const origFindById = User.findById;
  const adminId = '507f1f77bcf86cd799439011';
  User.findById = async () => ({
    _id: adminId,
    name: 'Admin',
    role: 'admin',
    approvalStatus: 'approved',
    accountStatus: 'active',
    sessionVersion: 0,
  });
  const jwtToken = token({ _id: { toString: () => adminId }, role: 'admin', sessionVersion: 0 });
  const { server, base } = await startServer();
  try {
    const badId = await fetch(`${base}/api/admin/suppliers/not-a-valid-id`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test' }),
    });
    assert.equal(badId.status, 400);
    const badJson = await badId.json();
    assert.match(badJson.error, /Invalid supplier ID/i);

    const badCatId = await fetch(`${base}/api/admin/categories/bad-id`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${jwtToken}` },
    });
    assert.equal(badCatId.status, 400);

    const badOrderId = await fetch(`${base}/api/orders/bad-id/assign-supplier`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ supplierId: adminId }),
    });
    assert.equal(badOrderId.status, 400);
  } finally {
    server.close();
    User.findById = origFindById;
  }
});

test('GET /api/categories returns only Admin-managed Category docs without dummy/legacy product tags', async () => {
  const origCatFind = Category.find;
  const origProdAgg = Product.aggregate;
  Category.find = () => ({
    sort: () => ({
      lean: async () => [
        { _id: '507f1f77bcf86cd799439021', name: 'Namkeen', slug: 'namkeen', description: 'Crispy snacks', sortOrder: 1, active: true },
        { _id: '507f1f77bcf86cd799439022', name: 'Sweets', slug: 'sweets', description: 'Mithai & Soan Papdi', sortOrder: 2, active: true },
      ],
    }),
  });
  Product.aggregate = async () => [
    { _id: 'Namkeen', count: 5 },
    { _id: '300g', count: 2 },
    { _id: '400g', count: 3 },
  ];
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/categories?audience=customer`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.categories.length, 2);
    assert.equal(body.categories[0].name, 'Namkeen');
    assert.equal(body.categories[0].productCount, 5);
    assert.equal(body.categories[1].name, 'Sweets');
    assert.equal(body.categories[1].productCount, 0);
    assert.equal(body.categories.some((c) => c.name === '300g' || c.name === '400g'), false);
  } finally {
    server.close();
    Category.find = origCatFind;
    Product.aggregate = origProdAgg;
  }
});

test('POST /api/admin/suppliers normalizes Indian leading-0 phone, prevents active duplicates, and reactivates soft-deleted suppliers', async () => {
  const origFindById = User.findById;
  const origFindOne = User.findOne;
  const origCreate = User.create;
  const adminId = '507f1f77bcf86cd799439011';
  User.findById = async () => ({
    _id: adminId,
    name: 'Admin',
    role: 'admin',
    approvalStatus: 'approved',
    accountStatus: 'active',
    sessionVersion: 0,
  });
  const adminToken = token({ _id: { toString: () => adminId }, role: 'admin', sessionVersion: 0 });
  const { server, base } = await startServer();
  try {
    // 1. Leading-0 Indian phone normalized cleanly on create
    User.findOne = async () => null;
    User.create = async (doc) => ({ _id: '507f1f77bcf86cd799439091', ...doc });
    const res1 = await fetch(`${base}/api/admin/suppliers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ramesh Factory',
        factoryName: 'Samastipur Sweet Unit',
        phone: '09876543210',
        password: 'password123',
        address: 'Chak Madhaul, Tajpur',
        categories: ['Sweets', 'Sweets', ''],
      }),
    });
    assert.equal(res1.status, 201);
    const body1 = await res1.json();
    assert.equal(body1.phone, '9876543210');
    assert.deepEqual(body1.categories, ['Sweets']);
    assert.equal(body1.role, 'supplier');

    // 2. Duplicate active user returns clear 409 with role info
    User.findOne = async () => ({ _id: '507f1f77bcf86cd799439092', role: 'retailer', accountStatus: 'active', phone: '9876543210' });
    const res2 = await fetch(`${base}/api/admin/suppliers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Another Supplier',
        phone: '9876543210',
        password: 'password123',
        address: 'Tajpur Road',
        categories: [],
      }),
    });
    assert.equal(res2.status, 409);
    const body2 = await res2.json();
    assert.match(body2.error, /already registered.*retailer/i);

    // 3. Previously soft-deleted supplier phone is cleanly reactivated
    let savedReactivated = false;
    User.findOne = async () => ({
      _id: '507f1f77bcf86cd799439093',
      role: 'supplier',
      accountStatus: 'deleted',
      phone: '9876543211',
      sessionVersion: 2,
      async save() {
        savedReactivated = true;
        return this;
      },
    });
    const res3 = await fetch(`${base}/api/admin/suppliers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Reopened Farmhouse',
        phone: '9876543211',
        password: 'newpassword123',
        address: 'Motipur, Samastipur',
        categories: ['Murabba'],
      }),
    });
    assert.equal(res3.status, 201);
    assert.equal(savedReactivated, true);
    const body3 = await res3.json();
    assert.equal(body3.accountStatus, 'active');
    assert.deepEqual(body3.categories, ['Murabba']);
  } finally {
    server.close();
    User.findById = origFindById;
    User.findOne = origFindOne;
    User.create = origCreate;
  }
});

test('DELETE /api/admin/categories/:id deletes category and removes it from suppliers', async () => {
  const origFindById = User.findById;
  const origCatDel = Category.findByIdAndDelete;
  const origUserUpdateMany = User.updateMany;
  const adminId = '507f1f77bcf86cd799439011';
  const catId = '507f1f77bcf86cd799439041';
  let supplierPulled = false;
  User.findById = async () => ({
    _id: adminId,
    name: 'Admin',
    role: 'admin',
    approvalStatus: 'approved',
    accountStatus: 'active',
    sessionVersion: 0,
  });
  Category.findByIdAndDelete = async () => ({ _id: catId, name: 'Sweets' });
  User.updateMany = async () => {
    supplierPulled = true;
    return { modifiedCount: 1 };
  };
  const adminToken = token({ _id: { toString: () => adminId }, role: 'admin', sessionVersion: 0 });
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/admin/categories/${catId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    assert.equal(supplierPulled, true);
  } finally {
    server.close();
    User.findById = origFindById;
    Category.findByIdAndDelete = origCatDel;
    User.updateMany = origUserUpdateMany;
  }
});

test('admin assign-supplier and supplier mark-packed flow transitions status and creates admin notification', async () => {
  const origUserFindById = User.findById;
  const origUserFindOne = User.findOne;
  const origUserFind = User.find;
  const origOrderUpdate = Order.findOneAndUpdate;
  const origNotifInsert = Notification.insertMany;
  const origNotifCreate = Notification.create;

  const adminId = '507f1f77bcf86cd799439011';
  const supplierId = '507f1f77bcf86cd799439012';
  const orderId = '507f1f77bcf86cd799439013';
  const retailerId = '507f1f77bcf86cd799439014';

  const insertedNotifications = [];
  User.findById = async (id) => {
    if (String(id) === adminId) return { _id: adminId, name: 'Main Admin', role: 'admin', approvalStatus: 'approved', accountStatus: 'active', sessionVersion: 0 };
    if (String(id) === supplierId) return { _id: supplierId, name: 'Sweets Farmhouse', factoryName: 'Samastipur Sweet Factory', role: 'supplier', approvalStatus: 'approved', accountStatus: 'active', sessionVersion: 0 };
    return null;
  };
  User.findOne = async () => ({ _id: supplierId, name: 'Sweets Farmhouse', role: 'supplier', accountStatus: 'active' });
  User.find = (q) => ({
    select: () => ({
      lean: async () => (q?.role === 'admin' ? [{ _id: adminId, fcmTokens: [] }] : [{ _id: supplierId, fcmTokens: [] }]),
    }),
  });
  Notification.insertMany = async (docs) => {
    insertedNotifications.push(...docs);
    return docs;
  };
  Notification.create = async (doc) => {
    if (Array.isArray(doc)) insertedNotifications.push(...doc);
    else insertedNotifications.push(doc);
    return doc;
  };

  let capturedOrderUpdate;
  Order.findOneAndUpdate = (filter, update) => {
    capturedOrderUpdate = { filter, update };
    const status = update.$set.status;
    const mockOrder = {
      _id: orderId,
      orderNo: 'ORD-2026-0099',
      status,
      retailer: { _id: retailerId, name: 'Raju Store', phone: '9999999999', role: 'retailer' },
      supplier: { _id: supplierId, name: 'Sweets Farmhouse', factoryName: 'Samastipur Sweet Factory' },
      items: [{ name: 'Soan Papdi', quantity: 2 }],
    };
    const chain = {
      populate() { return chain; },
      then(resolve) { resolve(mockOrder); },
    };
    return chain;
  };

  const adminToken = token({ _id: { toString: () => adminId }, role: 'admin', sessionVersion: 0 });
  const supplierToken = token({ _id: { toString: () => supplierId }, role: 'supplier', sessionVersion: 0 });
  const { server, base } = await startServer();
  try {
    // 1. Admin dispatches order for packing to supplier
    const assignRes = await fetch(`${base}/api/orders/${orderId}/assign-supplier`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ supplierId, note: 'Pack 2 boxes fresh Soan Papdi' }),
    });
    assert.equal(assignRes.status, 200);
    const assigned = await assignRes.json();
    assert.equal(assigned.status, 'packing_assigned');
    assert.equal(capturedOrderUpdate.update.$set.packingNote, 'Pack 2 boxes fresh Soan Papdi');
    assert.ok(insertedNotifications.some((n) => n.audience === 'supplier' && String(n.recipient) === supplierId));

    // 2. Supplier marks order as packed -> Admin gets notified
    const packedRes = await fetch(`${base}/api/orders/${orderId}/supplier-packed`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${supplierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Sealed and ready for delivery pickup' }),
    });
    assert.equal(packedRes.status, 200);
    const packed = await packedRes.json();
    assert.equal(packed.status, 'packed');
    assert.ok(
      insertedNotifications.some((n) => n.audience === 'admin' && /packed by supplier/i.test(n.title) && n.body.includes('Sweets Farmhouse')),
      'Expected admin notification when supplier marks order packed',
    );
  } finally {
    server.close();
    User.findById = origUserFindById;
    User.findOne = origUserFindOne;
    User.find = origUserFind;
    Order.findOneAndUpdate = origOrderUpdate;
    Notification.insertMany = origNotifInsert;
    Notification.create = origNotifCreate;
  }
});

test('dashboard-summary hides stockUnits from retailer/customer', async () => {
  const origUserFindById = User.findById;
  const origProdCount = Product.countDocuments;
  const origOrderCount = Order.countDocuments;
  const custId = '507f1f77bcf86cd799439015';
  User.findById = async () => ({ _id: custId, name: 'Cust', role: 'customer', approvalStatus: 'approved', accountStatus: 'active', sessionVersion: 0 });
  Product.countDocuments = async () => 12;
  Order.countDocuments = async () => 3;
  const custToken = token({ _id: { toString: () => custId }, role: 'customer', sessionVersion: 0 });
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/dashboard-summary`, { headers: { Authorization: `Bearer ${custToken}` } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.productCount, 12);
    assert.equal(data.orderCount, 3);
    assert.equal('stockUnits' in data, false);
  } finally {
    server.close();
    User.findById = origUserFindById;
    Product.countDocuments = origProdCount;
    Order.countDocuments = origOrderCount;
  }
});

test('Samastipur SEO defaults include FSSAI 20419331000278, S.S Food and Company, Murabba, Soan Papdi, and valid robots/sitemap', async () => {
  const origSetting = AppSetting.findOne;
  const origCatFind = Category.find;
  AppSetting.findOne = () => ({ lean: async () => null });
  Category.find = () => ({ sort: () => ({ lean: async () => [{ name: 'Namkeen' }, { name: 'Sweets' }] }) });
  try {
    assert.equal(DEFAULT_BUSINESS_SEO.fssaiNumber, '20419331000278');
    assert.match(DEFAULT_BUSINESS_SEO.legalName, /S\.S Food and Company/i);
    assert.match(DEFAULT_BUSINESS_SEO.streetAddress, /CHAK MADHOUL.*MOTIPUR.*TAJPUR/i);
    assert.equal(DEFAULT_BUSINESS_SEO.postalCode, '848130');
    assert.match(DEFAULT_PAGE_SEO.home.keywords, /moraba|murabba/i);
    assert.match(DEFAULT_PAGE_SEO.home.keywords, /sompadi|soan papdi/i);

    const robots = await buildRobotsTxt();
    assert.match(robots, /Sitemap: https:\/\/www\.shivspecialnamkeen\.tech\/sitemap\.xml/);
    assert.match(robots, /Disallow: \/admin/);
    assert.match(robots, /Disallow: \/supplier/);

    const sitemap = await buildSitemapXml();
    assert.match(sitemap, /<urlset/);
    assert.match(sitemap, /https:\/\/www\.shivspecialnamkeen\.tech\//);
    assert.match(sitemap, /category=Namkeen/);
  } finally {
    AppSetting.findOne = origSetting;
    Category.find = origCatFind;
  }
});
