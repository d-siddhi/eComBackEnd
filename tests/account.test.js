const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, m, start, stop, client, store, address, PASSWORD } = require('./helpers');
const { testOutbox } = require('../services/notification.service');

before(start);
after(stop);

const post = (url, body) => request(app).post(`/api${url}`).send(body);

test('register, verify, refresh rotation and logout', async () => {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/register').send({ firstName: 'Ravi', email: 'Ravi@Test.dev', password: PASSWORD });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.user.email, 'ravi@test.dev');
  assert.deepEqual(r.body.data.user.roles, ['user']);
  assert.ok(!JSON.stringify(r.body).includes('passwordHash'));
  assert.match(r.headers['set-cookie'][0], /HttpOnly/);

  const token = testOutbox.at(-1).text.match(/token=(\w+)/)[1];
  assert.equal((await post('/auth/verify-email', { token })).status, 200);
  assert.equal((await post('/auth/verify-email', { token })).status, 400);

  const refreshed = await agent.post('/api/auth/refresh');
  assert.equal(refreshed.status, 200);
  const bearer = { Authorization: `Bearer ${refreshed.body.data.accessToken}` };
  assert.equal((await request(app).get('/api/users/me').set(bearer)).body.data.isEmailVerified, true);
  assert.equal((await request(app).post('/api/auth/logout').set(bearer)).status, 200);
  assert.equal((await request(app).get('/api/users/me').set(bearer)).status, 401);
  assert.equal((await agent.post('/api/auth/refresh')).status, 401);
});

test('a rotated refresh token that is reused later ends the session', async () => {
  const c = await client();
  const login = await post('/auth/login', { email: c.email, password: PASSWORD });
  const old = login.headers['set-cookie'][0].split(';')[0];
  const next = await request(app).post('/api/auth/refresh').set('Cookie', old);
  const fresh = next.headers['set-cookie'][0].split(';')[0];
  await m.Session.updateMany({ user: c.user._id }, { lastUsedAt: new Date(Date.now() - 60000) });
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', old)).status, 401);
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', fresh)).status, 401);
});

test('nobody can register as staff, and operators in input are rejected', async () => {
  assert.equal((await post('/auth/register', { firstName: 'X', email: 'x@test.dev', password: PASSWORD, roles: ['admin'] })).status, 400);
  assert.equal((await post('/auth/login', { email: { $gt: '' }, password: { $gt: '' } })).status, 400);
  assert.equal((await post('/auth/login', { email: 'nobody@test.dev', password: PASSWORD })).status, 401);
});

test('password reset works once and ends old sessions', async () => {
  const c = await client();
  assert.equal((await post('/auth/forgot-password', { email: 'nobody@test.dev' })).status, 200);
  await post('/auth/forgot-password', { email: c.email });
  let mail;
  for (let i = 0; i < 50 && !(mail = testOutbox.find((x) => x.to === c.email && /Reset/.test(x.subject))); i++) await new Promise((r) => setTimeout(r, 20));
  const token = mail.text.match(/token=(\w+)/)[1];
  assert.equal((await post('/auth/reset-password', { token, password: 'NewPass456' })).status, 200);
  assert.equal((await post('/auth/reset-password', { token, password: 'NewPass789' })).status, 400);
  assert.equal((await c.get('/users/me')).status, 401);
  assert.equal((await post('/auth/login', { email: c.email, password: 'NewPass456' })).status, 200);
});

test('role rules are enforced by the API', async () => {
  const [customer, product, finance, inventory] = await Promise.all([client(), client('product_manager'), client('finance_staff'), client('inventory_staff')]);
  assert.equal((await request(app).get('/api/users/me')).status, 401);
  assert.equal((await request(app).get('/api/admin/users')).status, 401);
  for (const url of ['/admin/users', '/admin/settings', '/admin/audit-logs', '/admin/reports/sales', '/inventory', '/refunds', '/shipments', '/admin/coupons', '/admin/reviews']) {
    assert.equal((await customer.get(url)).status, 403, url);
  }
  assert.equal((await product.get('/refunds')).status, 403);
  assert.equal((await product.get('/admin/reports/sales')).status, 403);
  assert.equal((await inventory.get('/inventory')).status, 200);
  assert.equal((await inventory.get('/admin/reports/payments')).status, 403);
  assert.equal((await finance.get('/admin/reports/payments')).status, 200);
  assert.equal((await finance.get('/admin/users')).status, 403);
});

test('admin manages staff but cannot lock themselves out', async () => {
  const admin = await client('super_admin');
  const s = await admin.post('/admin/users', { firstName: 'S', email: 'staff@test.dev', password: PASSWORD, roles: ['customer_support'], department: 'Care' });
  assert.equal(s.status, 201);
  assert.equal(s.body.data.passwordHash, undefined);
  assert.equal((await admin.patch(`/admin/users/${admin.user._id}`, { roles: ['user'] })).status, 409);
  const other = await client();
  assert.equal((await admin.patch(`/admin/users/${other.user._id}`, { accountStatus: 'suspended' })).status, 200);
  assert.equal((await other.get('/users/me')).status, 401);
});

test('addresses are private and only one is the default', async () => {
  const [a, b] = await Promise.all([client(), client()]);
  const one = (await a.post('/users/me/addresses', address)).body.data;
  assert.equal(one.isDefault, true);
  await a.post('/users/me/addresses', { ...address, isDefault: true });
  assert.equal((await a.get('/users/me/addresses')).body.data.filter((x) => x.isDefault).length, 1);
  assert.equal((await b.patch(`/addresses/${one._id}`, { city: 'X' })).status, 404);
  assert.equal((await b.del(`/addresses/${one._id}`)).status, 404);
});

test('CORS allows only configured origins', async () => {
  const get = (origin) => request(app).get('/api/health').set('Origin', origin);
  assert.equal((await get('http://localhost:4200')).headers['access-control-allow-origin'], 'http://localhost:4200');
  assert.equal((await get('http://evil.test')).headers['access-control-allow-origin'], undefined);
});

test('uploads accept real images only', async () => {
  const c = await client();
  const { accessToken } = (await post('/auth/login', { email: c.email, password: PASSWORD })).body.data;
  const send = (buf) => request(app).post('/api/uploads').set('Authorization', `Bearer ${accessToken}`).attach('images', buf, { filename: 'a.png', contentType: 'image/png' });
  assert.equal((await send(Buffer.from('<script>alert(1)</script>'))).status, 400);
  const good = await send(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]));
  assert.equal(good.status, 201);
  const url = good.body.data.urls[0];
  assert.equal((await request(app).get(url)).status, 200);
  require('fs').unlinkSync(require('path').join(__dirname, '..', url));
});

test('catalogue: hierarchy, search, filters, variants, visibility', async () => {
  const { admin, category, product, ok } = await store({ price: 250 });
  const child = await ok(admin.post('/categories', { name: 'Trail Shoes', parent: category._id }));
  assert.equal((await admin.patch(`/categories/${category._id}`, { parent: child._id })).status, 400);
  const brand = await ok(admin.post('/brands', { name: 'Zephyr' }));
  const shoe = await ok(admin.post('/products', { name: 'Runner (Pro)', sku: 'RUN-1', category: child._id, brand: brand._id, price: 900, costPrice: 300, status: 'active' }));
  const v = await ok(admin.post(`/products/${shoe._id}/variants`, { sku: 'RUN-1-9', attributes: [{ name: 'Size', value: '9' }], price: 950 }));
  await ok(admin.post('/stock-movements', { product: shoe._id, variant: v._id, type: 'receipt', quantity: 3, reason: 'In' }));
  assert.equal((await admin.post('/products', { name: 'Dup', sku: 'run-1-9', category: child._id, price: 1 })).status, 409);
  const draft = await ok(admin.post('/products', { name: 'Runner Draft', sku: 'RUN-2', category: child._id, price: 900 }));

  const find = async (qs) => { const r = await request(app).get(`/api/products/search?${qs}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.data.map((p) => p.sku); };
  assert.deepEqual(await find('q=runner'), ['RUN-1']);
  assert.deepEqual(await find('q=zephyr runner'), ['RUN-1']);
  assert.deepEqual(await find('q=RUN-1-9'), ['RUN-1']);
  assert.deepEqual(await find(`q=${encodeURIComponent('(pro')}`), ['RUN-1']);
  assert.deepEqual(await find('attributes=size:9&inStock=true'), ['RUN-1']);
  assert.deepEqual(await find('brand=zephyr&maxPrice=500'), []);
  assert.deepEqual((await find(`category=${category.slug}&sort=price_asc`)), [product.sku, 'RUN-1']);
  assert.equal((await request(app).get(`/api/products/${draft._id}`)).status, 404);
  const detail = await request(app).get('/api/products/runner-pro-run-1');
  assert.equal(detail.body.data.variants[0].availableQuantity, 3);
  assert.equal(detail.body.data.costPrice, undefined);
  assert.equal((await admin.get(`/products/${shoe._id}`)).body.data.costPrice, 300);

  await ok(admin.patch(`/categories/${category._id}`, { status: 'inactive' }));
  assert.deepEqual(await find('q=runner'), []);
  assert.equal((await request(app).get(`/api/products/${shoe._id}`)).status, 404);
  assert.equal((await request(app).get('/api/home')).status, 200);
});
