const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, request, app, m, store } = require('./helpers');
const { addCatalogue, clearProducts, removeCatalogue } = require('../scripts/seed-catalogue');

before(start);
after(stop);

const photo = (n) => `https://example.com/${n}.jpg`;
const base = { b: 'Demo Brand', p: 499, m: 999, h: 'Short', d: 'Long text', i: [photo(1), photo(2)], a: [['Fabric', 'Cotton'], ['Pattern', 'Solid']], k: ['demo'] };
const sizes = ['S', 'M', 'L', 'XL'].map((x, i) => ({ a: [['Size', x]], p: 499 + i * 100 }));
const items = [
  { ...base, s: 'NX-SHIRT1', n: 'Demo Cotton Shirt', t: 'Fashion', c: "Men's Shirts", v: sizes },
  { ...base, s: 'NX-PHONE1', n: 'Demo Phone', t: 'Mobiles and Tablets', c: 'Android Phones', f: 1 },
];

test('the demo catalogue can be added twice and taken out again without touching other products', async () => {
  const own = await store();
  const count = async () => Promise.all([m.Product, m.ProductVariant, m.Inventory, m.StockMovement, m.ProductReview, m.Brand, m.Category, m.User, m.Seller].map((M) => M.countDocuments()));
  const start0 = await count();
  await addCatalogue(items);
  const added = await count();
  await addCatalogue(items);
  assert.deepEqual(await count(), added);

  const shirt = (await request(app).get('/api/products?q=cotton+shirt')).body.data[0];
  const detail = (await request(app).get(`/api/products/${shirt.slug}`)).body.data;
  assert.equal(detail.images.length, 2);
  assert.deepEqual(detail.variants.map((v) => v.price), [499, 599, 699, 799]);
  assert.ok(detail.attributes.some((a) => a.name === 'Fabric' && a.value === 'Cotton'));
  const { summary } = (await request(app).get(`/api/products/${shirt._id}/reviews`)).body;
  assert.ok(summary.count >= 3);
  assert.deepEqual([detail.ratingAverage, detail.ratingCount], [summary.average, summary.count]);

  const sold = await m.Product.find({ seller: { $ne: null } }).lean();
  assert.ok(sold.length > 0);
  for (const p of sold) {
    const shop = (await request(app).get(`/api/shops/${p.seller}`)).body.data;
    assert.equal((await request(app).get(`/api/products/${p.slug}`)).body.data.soldBy, shop.shopName);
  }
  assert.equal((await m.Product.findById(own.product._id)).seller, undefined);

  await removeCatalogue(items);
  assert.deepEqual(await count(), start0);
  assert.equal((await m.Product.findById(own.product._id)).ratingCount, 0);
});

test('replacing the catalogue keeps accounts and hides only what was ordered', async () => {
  const kept = await store();
  const gone = await store();
  const users = await m.User.countDocuments();
  await m.Order.collection.insertOne({ orderNumber: 'ORD-1', items: [{ product: kept.product._id }] });
  await clearProducts();
  assert.equal(await m.User.countDocuments(), users);
  assert.equal(await m.Product.exists({ _id: gone.product._id }), null);
  assert.equal((await m.Product.findById(kept.product._id)).status, 'inactive');
  assert.ok(await m.Inventory.exists({ product: kept.product._id }));
  await addCatalogue(items);
  assert.equal((await request(app).get('/api/products')).body.pagination.total, 2);
  assert.deepEqual((await request(app).get('/api/categories')).body.data.map((c) => c.name).sort(), ['Fashion', 'Mobiles and Tablets']);
});
