const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, m, start, stop, client, store } = require('./helpers');

before(start);
after(stop);

const receive = (s, body) => s.ok(s.admin.post('/stock-movements', { type: 'receipt', reason: 'Delivery', ...body }));
const messages = async (c) => (await c.get('/notifications')).body.data.filter((n) => n.type === 'stock');

test('buy again fills the cart at today\'s prices and reports what is missing', async () => {
  const s = await store({ price: 100, stock: 10 });
  const gone = await s.ok(s.admin.post('/products', { name: 'Short lived', sku: 'GONE', category: s.category._id, price: 5, status: 'active' }));
  await receive(s, { product: gone._id, quantity: 5 });
  const [c, other] = await Promise.all([client(), client()]);
  await s.ok(c.post('/cart/items', { product: gone._id, quantity: 1 }));
  const order = await s.ok(s.buy(c, { quantity: 2 }));
  await s.ok(s.admin.patch(`/products/${s.product._id}`, { price: 120 }));
  await s.ok(s.admin.del(`/products/${gone._id}`));

  const cart = await s.ok(c.post(`/orders/${order._id}/buy-again`));
  assert.deepEqual(cart.items.map((i) => [i.product.name, i.quantity, i.unitPrice]), [[s.product.name, 2, 120]]);
  assert.equal(cart.added, 1);
  assert.deepEqual(cart.skipped.map((i) => [i.name, i.message]), [['Short lived', 'It is no longer sold']]);
  assert.equal((await c.get('/cart')).body.data.items.length, 1);
  assert.equal((await other.post(`/orders/${order._id}/buy-again`)).status, 404);
  assert.equal((await s.admin.post(`/orders/${order._id}/buy-again`)).status, 404); // Staff can read orders, not shop from them.
});

test('an invoice is ready once paid, adds up, and is private', async () => {
  const s = await store({ price: 118, taxRate: 18 });
  const [c, other] = await Promise.all([client(), client()]);
  const order = await s.ok(s.buy(c, { quantity: 2 }));
  const url = `/orders/${order._id}/invoice`;
  assert.equal((await c.get(url)).body.error.code, 'INVOICE_NOT_READY');
  await s.deliver(order);
  await s.ok(s.admin.patch(`/products/${s.product._id}`, { price: 999, name: 'Renamed' }));
  const invoice = await s.ok(c.get(url));
  assert.equal(invoice.orderNumber, order.orderNumber);
  assert.deepEqual([invoice.items[0].name, invoice.items[0].unitPrice, invoice.items[0].taxAmount, invoice.items[0].lineTotal], [s.product.name, 118, 36, 236]);
  assert.equal(invoice.items.reduce((n, i) => n + i.lineTotal, 0) + invoice.totals.shippingCharge, invoice.totals.grandTotal);
  assert.equal((await other.get(url)).status, 404);
  assert.equal((await s.admin.get(url)).status, 200);

  const cancelled = await s.ok(s.buy(c));
  await s.ok(c.post(`/orders/${cancelled._id}/cancel`, { reason: 'Changed my mind' }));
  assert.equal((await c.get(`/orders/${cancelled._id}/invoice`)).status, 409);
});

test('people waiting for a product are told once when it is back', async () => {
  const s = await store({ stock: 0 });
  const [a, b] = await Promise.all([client(), client()]);
  const body = { product: s.product._id };
  await Promise.all([a, b].map((c) => s.ok(c.post('/stock-alerts', body))));
  const [alert] = await s.ok(a.post('/stock-alerts', body)); // Asking twice changes nothing.
  assert.equal((await a.get('/stock-alerts')).body.data.length, 1);
  assert.equal((await b.del(`/stock-alerts/${alert._id}`)).status, 404);
  await s.ok(a.del(`/stock-alerts/${alert._id}`));

  // Nothing is sent while the product is off sale, and it is sent when it returns.
  await s.ok(s.admin.del(`/products/${s.product._id}`));
  await receive(s, { product: s.product._id, quantity: 1 });
  assert.equal((await messages(b)).length, 0);
  await s.ok(s.admin.patch(`/products/${s.product._id}`, { status: 'active' }));
  await receive(s, { product: s.product._id, quantity: 1 });
  assert.equal((await messages(b)).length, 1);
  assert.equal((await messages(b))[0].resourceId, s.product._id);
  assert.equal((await messages(a)).length, 0);
  assert.equal((await b.get('/stock-alerts')).body.data.length, 0);
  assert.equal((await b.post('/stock-alerts', body)).body.error.code, 'IN_STOCK');
});

test('a cancelled order frees stock and tells the next person', async () => {
  const s = await store({ stock: 1 });
  const [buyer, waiting] = await Promise.all([client(), client()]);
  const order = await s.ok(s.buy(buyer));
  await s.ok(waiting.post('/stock-alerts', { product: s.product._id }));
  await s.ok(buyer.post(`/orders/${order._id}/cancel`, { reason: 'Changed my mind' }));
  assert.equal((await messages(waiting)).length, 1);
});

test('waiting for one option ignores the others', async () => {
  const s = await store({ stock: 0 });
  const [small, large] = await Promise.all(['S', 'L'].map((v) => s.ok(s.admin.post(`/products/${s.product._id}/variants`, { sku: `OPT-${v}`, attributes: [{ name: 'Size', value: v }] }))));
  const [one, any] = await Promise.all([client(), client()]);
  await s.ok(one.post('/stock-alerts', { product: s.product._id, variant: large._id }));
  await s.ok(any.post('/stock-alerts', { product: s.product._id }));
  await receive(s, { product: s.product._id, variant: small._id, quantity: 2 });
  assert.deepEqual([(await messages(one)).length, (await messages(any)).length], [0, 1]);
  await receive(s, { product: s.product._id, variant: large._id, quantity: 2 });
  assert.equal((await messages(one)).length, 1);
});

test('a shop page is public, shows only that shop and hides private details', async () => {
  const s = await store();
  const c = await client();
  const shop = await s.ok(c.post('/seller/shop', { shopName: 'Asha Crafts', description: 'Handmade', phone: '+91 9811111111', city: 'Pune', taxNumber: 'TAX123' }));
  const get = (url) => request(app).get(`/api${url}`);
  assert.equal((await get(`/shops/${c.user._id}`)).status, 404); // Not approved yet.
  await s.ok(s.admin.patch(`/admin/sellers/${shop._id}/decision`, { decision: 'approved' }));
  const product = await s.ok(c.post('/products', { name: 'Basket', sku: 'BASKET', category: s.category._id, price: 50, status: 'active' }));
  await s.ok(c.post('/products', { name: 'Unfinished', sku: 'DRAFT', category: s.category._id, price: 50 }));
  const page = (await get(`/shops/${c.user._id}`)).body.data;
  assert.equal(page.shopName, 'Asha Crafts');
  assert.ok(!/9811111111|TAX123/.test(JSON.stringify(page)));
  assert.deepEqual((await get(`/products?seller=${c.user._id}`)).body.data.map((p) => p._id), [product._id]);
  assert.equal((await get('/shops/nonsense')).status, 400);
  assert.equal((await get('/products?seller=nonsense')).status, 400);
  await s.ok(s.admin.patch(`/admin/sellers/${shop._id}/decision`, { decision: 'suspended', note: 'Checking' }));
  assert.equal((await get(`/shops/${c.user._id}`)).status, 404);
  assert.equal((await get(`/products?seller=${c.user._id}`)).body.data.length, 0);
});
