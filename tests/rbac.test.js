const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, m, start, stop, client, store, address, PASSWORD, randomUUID } = require('./helpers');
const { ROLES, PERMISSIONS, permissionsOf } = require('../config/rbac');
const { migrateRoles } = require('../scripts/migrate-roles');

before(start);
after(stop);

const shop = (shopName) => ({ shopName, phone: '+91 9876543210', city: 'Pune' });
let n = 0;
/** A seller approved through the real application, with one stocked product. */
async function seller(s, price = 200) {
  const c = await client();
  const application = await s.ok(c.post('/seller/shop', shop(`Shop ${++n}`)));
  await s.ok(s.admin.patch(`/admin/sellers/${application._id}/decision`, { decision: 'approved' }));
  const product = await s.ok(c.post('/products', { name: `Item ${n}`, sku: `SELL-${n}`, category: s.category._id, price, status: 'active' }));
  await s.ok(c.post('/stock-movements', { product: product._id, type: 'receipt', quantity: 5, reason: 'In' }));
  return { c, product, application };
}

test('administrators: super admin has every staff permission, admin all but three', () => {
  const personal = ['orders.place', 'products.own', 'sales.own', 'deliveries.own'];
  const all = Object.keys(PERMISSIONS).filter((p) => !personal.includes(p));
  assert.deepEqual(permissionsOf([ROLES.SUPER_ADMIN]), all);
  assert.deepEqual(all.filter((p) => !permissionsOf([ROLES.ADMIN]).includes(p)), ['admins.manage', 'settings.manage', 'audit.view']);
  assert.deepEqual(permissionsOf([ROLES.USER]), []);
});

test('sign-in returns permissions, and /users/me follows role changes at once', async () => {
  const c = await client('finance_staff');
  const login = await request(app).post('/api/auth/login').send({ email: c.email, password: PASSWORD });
  assert.deepEqual(login.body.data.user.permissions, permissionsOf(['finance_staff']));
  await m.User.updateOne({ _id: c.user._id }, { roles: ['user'] });
  assert.deepEqual((await c.get('/users/me')).body.data.permissions, []);
  assert.equal((await c.get('/refunds')).status, 403);
});

test('an admin cannot create, change or become an administrator', async () => {
  const [root, admin, other] = await Promise.all([client('super_admin'), client('admin'), client('admin')]);
  const body = (email, role) => ({ firstName: 'N', email, password: PASSWORD, roles: [role] });
  for (const role of ['admin', 'super_admin']) assert.equal((await admin.post('/admin/users', body(`no-${role}@test.dev`, role))).status, 403);
  assert.equal((await admin.patch(`/admin/users/${admin.user._id}`, { roles: ['super_admin'] })).status, 403);
  assert.equal((await admin.patch(`/admin/users/${other.user._id}`, { accountStatus: 'suspended' })).status, 403);
  assert.equal((await admin.patch(`/admin/users/${root.user._id}`, { roles: ['user'] })).status, 403);
  const plain = await client();
  assert.equal((await admin.patch(`/admin/users/${plain.user._id}`, { roles: ['admin'] })).status, 403);
  assert.equal((await admin.patch(`/admin/users/${plain.user._id}`, { roles: ['user', 'marketing'] })).status, 200);
  assert.equal((await admin.post('/admin/users', body('driver@test.dev', 'delivery'))).status, 201);
  assert.equal((await root.post('/admin/users', body('second@test.dev', 'admin'))).status, 201);
  assert.equal((await root.patch(`/admin/users/${other.user._id}`, { roles: ['user'] })).status, 200);
  for (const url of ['/admin/settings', '/admin/audit-logs']) { assert.equal((await admin.get(url)).status, 403); assert.equal((await root.get(url)).status, 200); }
  const { roles } = (await admin.get('/admin/roles')).body.data;
  assert.equal(roles.length, 13);
});

test('a user becomes a buyer at checkout, not before', async () => {
  const s = await store();
  const c = await client();
  const roles = async () => (await c.get('/users/me')).body.data.roles;
  await s.ok(c.post('/cart/items', { product: s.product._id, quantity: 1 }));
  assert.deepEqual(await roles(), ['user']);
  assert.equal((await c.post('/checkout/validate', { address })).status, 200);
  assert.deepEqual(await roles(), ['user', 'buyer']);
  assert.equal((await c.post('/orders', { address, shippingMethodId: s.method._id, paymentMethod: 'cod' }, { 'Idempotency-Key': randomUUID() })).status, 201);
  assert.deepEqual(await roles(), ['user', 'buyer']);
});

test('seller applications: apply, reject, reapply, approve, suspend', async () => {
  const s = await store();
  const c = await client();
  assert.equal((await c.get('/seller/products')).status, 403);
  const a = await s.ok(c.post('/seller/shop', shop('Lotus')));
  assert.equal((await c.post('/seller/shop', shop('Again'))).status, 409);
  assert.equal((await (await client()).post('/seller/shop', shop('LOTUS'))).status, 409);
  const decide = (decision, note) => s.admin.patch(`/admin/sellers/${a._id}/decision`, { decision, note });
  assert.equal((await c.patch(`/admin/sellers/${a._id}/decision`, { decision: 'approved' })).status, 403);
  assert.equal((await decide('rejected')).status, 400);
  assert.equal((await decide('rejected', 'Add a tax number')).status, 200);
  assert.equal((await c.get('/seller/shop')).body.data.decisionNote, 'Add a tax number');
  assert.equal((await c.post('/seller/shop', { ...shop('Lotus'), taxNumber: 'GST1' })).status, 201);
  // The role cannot be handed out without an approved shop.
  assert.equal((await s.admin.patch(`/admin/users/${c.user._id}`, { roles: ['user', 'seller'] })).status, 409);
  assert.equal((await decide('approved')).status, 200);
  assert.equal((await c.get('/seller/products')).status, 200);
  const p = await s.ok(c.post('/products', { name: 'Vase', sku: 'VASE', category: s.category._id, price: 10, status: 'active' }));
  assert.equal((await request(app).get(`/api/products/${p._id}`)).body.data.soldBy, 'Lotus');
  // Editing other roles keeps the seller role.
  await s.ok(s.admin.patch(`/admin/users/${c.user._id}`, { roles: ['user', 'buyer'] }));
  assert.equal((await c.get('/seller/products')).status, 200);
  assert.equal((await decide('suspended', 'Complaints')).status, 200);
  assert.equal((await c.get('/seller/products')).status, 403);
  assert.equal((await request(app).get(`/api/products/${p._id}`)).status, 404);
  assert.equal((await (await client('admin')).post('/seller/shop', shop('Mine'))).status, 409);
});

test('a seller reaches only their own products, stock and sales', async () => {
  const s = await store();
  const [a, b] = [await seller(s), await seller(s, 300)];
  const draft = await s.ok(b.c.post('/products', { name: 'Secret', sku: 'SECRET', category: s.category._id, price: 1, costPrice: 1 }));
  for (const foreign of [b.product, s.product]) {
    assert.equal((await a.c.patch(`/products/${foreign._id}`, { price: 1 })).status, 404);
    assert.equal((await a.c.del(`/products/${foreign._id}`)).status, 404);
    assert.equal((await a.c.post(`/products/${foreign._id}/variants`, { sku: `V-${foreign.sku}`, attributes: [{ name: 'Size', value: 'M' }] })).status, 404);
    assert.equal((await a.c.post('/stock-movements', { product: foreign._id, type: 'receipt', quantity: 1, reason: 'x' })).status, 404);
    const row = await m.Inventory.findOne({ product: foreign._id });
    assert.equal((await a.c.patch(`/inventory/${row._id}`, { lowStockThreshold: 1 })).status, 404);
    assert.equal((await a.c.get(`/inventory?product=${foreign._id}`)).body.data.length, 0);
    assert.equal((await a.c.get(`/stock-movements?product=${foreign._id}`)).body.data.length, 0);
  }
  assert.equal((await a.c.get(`/products/${draft._id}`)).status, 404);
  assert.equal((await b.c.get(`/products/${draft._id}`)).body.data.costPrice, 1);
  assert.deepEqual((await a.c.get('/seller/products')).body.data.map((p) => p.sku), [a.product.sku]);
  assert.deepEqual((await a.c.get('/inventory')).body.data.map((i) => i.product.sku), [a.product.sku]);
  assert.equal((await a.c.patch(`/products/${a.product._id}`, { isFeatured: true })).status, 403);
  assert.equal((await a.c.patch(`/products/${a.product._id}`, { seller: b.c.user._id })).status, 400);
  assert.equal((await a.c.patch(`/products/${a.product._id}`, { price: 250 })).status, 200);
  assert.equal((await a.c.post('/categories', { name: 'Mine' })).status, 403);

  // One order with items from both sellers and the store.
  const c = await client();
  for (const p of [a.product, b.product, s.product]) await s.ok(c.post('/cart/items', { product: p._id, quantity: 1 }));
  const order = await s.ok(c.post('/orders', { address, shippingMethodId: s.method._id, paymentMethod: 'cod' }, { 'Idempotency-Key': randomUUID() }));
  const sales = (await a.c.get('/seller/orders')).body.data;
  assert.equal(sales.length, 1);
  assert.deepEqual([sales[0].items.map((i) => i.sku), sales[0].total], [[a.product.sku], 250]);
  const seen = JSON.stringify(sales) + JSON.stringify((await a.c.get('/stock-movements')).body);
  for (const secret of [address.phone, address.line1, address.recipientName, c.email, b.product.sku, 'actor']) assert.ok(!seen.includes(secret), secret);
  assert.equal((await a.c.get(`/orders/${order._id}`)).status, 404);
  const summary = (await a.c.get('/seller/summary')).body.data;
  assert.deepEqual(summary.last30Days, { orders: 1, units: 1, value: 250 });
  assert.equal(summary.openOrders, 1);
});

test('a delivery partner sees and updates only assigned deliveries', async () => {
  const s = await store();
  const [mine, other, buyer] = await Promise.all([client('delivery'), client('delivery'), client()]);
  const shipment = await s.ship(await s.ok(s.buy(buyer)));
  const assign = (id) => s.admin.patch(`/shipments/${shipment._id}/assign`, { deliveryPartner: id });
  assert.equal((await assign(buyer.user._id)).status, 400);
  assert.equal((await mine.patch(`/shipments/${shipment._id}/assign`, { deliveryPartner: mine.user._id })).status, 403);
  assert.equal((await assign(mine.user._id)).status, 200);
  const partners = (await s.admin.get('/delivery-partners')).body.data.map((p) => p._id);
  assert.ok(partners.includes(String(mine.user._id)) && !partners.includes(String(buyer.user._id)));

  const step = (c, status, note) => c.patch(`/deliveries/${shipment._id}/status`, { status, note });
  assert.equal((await other.get('/deliveries')).body.data.length, 0);
  assert.equal((await step(other, 'out_for_delivery')).status, 404);
  assert.equal((await step(mine, 'out_for_delivery')).status, 409); // The store has not dispatched it yet.
  assert.equal((await step(mine, 'dispatched')).status, 400);
  await s.ok(s.admin.patch(`/shipments/${shipment._id}/status`, { status: 'dispatched' }));
  const [d] = (await mine.get('/deliveries')).body.data;
  assert.equal(d.collect, 140);
  assert.equal(d.address.phone, address.phone);
  assert.ok(!JSON.stringify(d).includes(buyer.email));
  assert.equal((await step(mine, 'out_for_delivery')).status, 200);
  assert.equal((await step(mine, 'failed_delivery')).status, 400);
  assert.equal((await step(mine, 'failed_delivery', 'Nobody home')).status, 200);
  assert.equal((await step(mine, 'out_for_delivery')).status, 200);
  assert.equal((await step(mine, 'delivered')).status, 200);
  assert.equal((await mine.get('/deliveries')).body.data.length, 0);
  const [done] = (await mine.get('/deliveries?view=done')).body.data;
  assert.equal(done.address, undefined);
  assert.equal((await m.Order.findById(shipment.order)).paymentStatus, 'paid');
  assert.equal((await assign(other.user._id)).status, 409);
});

test('old accounts move to the new roles', async () => {
  await m.User.deleteMany({});
  const s = { a: await client('admin'), c: await client(), b: await client() };
  const set = (c, roles) => m.User.collection.updateOne({ _id: c.user._id }, { $set: { roles } });
  await set(s.c, ['customer']);
  await set(s.b, ['customer', 'marketing']);
  await m.Order.collection.insertOne({ user: s.b.user._id, orderNumber: 'OLD', idempotencyKey: 'old-order' });
  await migrateRoles();
  await migrateRoles();
  const roles = async (c) => (await m.User.findById(c.user._id)).roles.slice().sort();
  assert.deepEqual(await roles(s.a), ['super_admin']);
  assert.deepEqual(await roles(s.c), ['user']);
  assert.deepEqual(await roles(s.b), ['buyer', 'marketing', 'user']);
});
