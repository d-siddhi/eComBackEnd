const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, request, app, m, store } = require('./helpers');
const { addCatalogue, removeCatalogue } = require('../scripts/seed-catalogue');

before(start);
after(stop);

const photo = (n) => `https://example.com/${n}.jpg`;
const base = { b: 'Demo Brand', p: 499, m: 999, h: 'Short', d: 'Long text', i: [photo(1), photo(2)], a: [['Fabric', 'Cotton'], ['Pattern', 'Solid']], k: ['clothing'] };
const items = [
  { ...base, s: 'FK-SHIRT1', n: 'Demo Cotton Shirt', t: 'Clothing', c: "Men's Shirts" },
  { ...base, s: 'AZ-PHONE1', n: 'Demo Phone', t: 'Electronics', c: 'Mobile Phones', r: 4.5 },
];

test('the demo catalogue can be added twice and taken out again without touching other products', async () => {
  const own = await store();
  const count = async () => Promise.all([m.Product, m.ProductVariant, m.Inventory, m.StockMovement, m.ProductReview, m.Brand, m.Category].map((M) => M.countDocuments()));
  const start0 = await count();
  await addCatalogue(items);
  const added = await count();
  await addCatalogue(items);
  assert.deepEqual(await count(), added);

  const shirt = (await request(app).get('/api/products?q=cotton+shirt')).body.data[0];
  const detail = (await request(app).get(`/api/products/${shirt.slug}`)).body.data;
  assert.equal(detail.images.length, 2);
  assert.equal(detail.variants.length, 4);
  assert.ok(detail.attributes.some((a) => a.name === 'Fabric' && a.value === 'Cotton'));
  const { summary } = (await request(app).get(`/api/products/${shirt._id}/reviews`)).body;
  assert.ok(summary.count >= 3);
  assert.deepEqual([detail.ratingAverage, detail.ratingCount], [summary.average, summary.count]);

  await removeCatalogue(items);
  assert.deepEqual(await count(), start0);
  assert.equal((await m.Product.findById(own.product._id)).ratingCount, 0);
});
