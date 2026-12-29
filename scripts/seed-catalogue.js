/**
 * Fills a development store with a large demo catalogue: products with photos and specifications, sizes, stock, ratings and reviews.
 *   npm run seed:catalogue               add everything (safe to run again, or to continue after a lost connection)
 *   npm run seed:catalogue -- --remove   take it all out again
 *
 * The products in data/catalogue.jsonl.gz are real listings: a public Flipkart sample (2016) and Amazon Reviews 2023 metadata.
 * Their photos load from those shops' image servers. The reviews, stock and sales figures are INVENTED by this script,
 * and the brands and photos belong to others, so it refuses to run against a live shop.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const mongoose = require('mongoose');
const env = require('../config/env');
const { connectDb } = require('../config/db');
const { round2, slugify } = require('../utils/helpers');
const { Brand, Cart, Category, Inventory, Order, Product, ProductReview, ProductVariant, StockAlert, StockMovement, Wishlist } = require('../models');

const FILE = path.join(__dirname, '..', 'data', 'catalogue.jsonl.gz');
const BATCH = 500;
const DAY = 86400000;

// Ids come from the SKU or name, so a second run finds what the first one added instead of adding copies.
const hash = (text) => crypto.createHash('sha1').update(text).digest();
const idFor = (text) => new mongoose.Types.ObjectId(hash(`demo:${text}`).subarray(0, 12));
/** Every invented review points to this order, which does not exist. That is how they are told apart from real ones. */
const DEMO_ORDER = idFor('order');

/** Repeatable random numbers, so each run gives a product the same stock and reviews. */
function randomFor(text) {
  let a = hash(text).readUInt32LE(0);
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { next, int, pick: (list) => list[int(0, list.length - 1)] };
}

const LOW_TAX = { Clothing: 5, Groceries: 5, Jewellery: 3 };
const RETURN_DAYS = { Electronics: 7, Appliances: 7, Clothing: 14, 'Shoes and Bags': 14 };
const NOT_RETURNABLE = ['Groceries', 'Innerwear and Sleepwear'];
const SIZES = {
  "Women's Western Wear": ['S', 'M', 'L', 'XL'], "Women's Ethnic Wear": ['S', 'M', 'L', 'XL', 'XXL'], "Men's T-Shirts": ['S', 'M', 'L', 'XL'], "Men's Shirts": ['38', '40', '42', '44'],
  "Men's Clothing": ['S', 'M', 'L', 'XL'], "Women's Footwear": ['4', '5', '6', '7', '8'], "Men's Footwear": ['6', '7', '8', '9', '10'],
};
const ONE_SIZE = /saree|sari\b|dupatta|stole|scarf|shawl|fabric|material|unstitched|free size|socks|tie\b|cufflink|cap\b|belt|handkerchief|insole|lace|polish|cravat|muffler|gloves/i;
const WAIST = /jean|trouser|pant|chino|cargo|shorts/i;
function sizesOf(item) {
  if (!SIZES[item.c] || ONE_SIZE.test(item.n) || item.a.some(([k, v]) => /^size$/i.test(k) || /free size/i.test(v))) return [];
  return item.t === 'Clothing' && WAIST.test(item.n) ? ['30', '32', '34', '36'] : SIZES[item.c];
}

const FIRST = 'Aarav Aditi Akash Amit Ananya Anjali Arjun Bhavna Chetan Deepak Divya Farhan Gaurav Harpreet Imran Isha Karan Kavya Kiran Lakshmi Manish Meera Mohit Naveen Neha Nikhil Pooja Priya Rahul Rajesh Ravi Ritu Rohan Sachin Sana Sandeep Shreya Sneha Sunil Suresh Swati Tanvi Uma Varun Vikram Vinay Yash Zoya'.split(' ');
const LETTERS = 'ABCDGHIJKLMNPRSTV'.split('');
const TITLES = {
  5: ['Excellent product', 'Worth every rupee', 'Loved it', 'Highly recommended', 'Terrific purchase', 'Must buy', 'Just wow', 'Perfect'],
  4: ['Very good', 'Good quality product', 'Value for money', 'Pretty good', 'Happy with it', 'Nice product'],
  3: ['Decent product', 'Just okay', 'Fair', 'Does the job', 'Average'], 2: ['Not up to the mark', 'Expected better', 'Below average', 'Could be better'], 1: ['Very disappointed', 'Not recommended', 'Waste of money', 'Poor quality'],
};
// What buyers talk about in each department: [praise, complaint].
const TALK = {
  Clothing: [['The fabric is soft and comfortable.', 'Fits just as expected.', 'The colour is the same as in the photos.', 'Stitching is neat and it held up well after washing.'], ['The fabric is thinner than I expected.', 'The colour faded a little after the first wash.', 'The fitting is a bit loose.']],
  'Shoes and Bags': [['Very comfortable for daily use.', 'Looks stylish and the finish is good.', 'The size was right.', 'Sturdy and well made.'], ['It feels tight for the first few days.', 'The finish is not great up close.', 'The material feels cheap.']],
  Electronics: [['Works perfectly and was easy to set up.', 'Performance is great for this price.', 'Build quality feels solid.', 'I have used it every day without any problem.'], ['It stopped working properly after a few weeks.', 'Build quality feels average.', 'The instructions were not clear.']],
  Appliances: [['Easy to use and works quietly.', 'It has made daily work much easier.', 'Solid build and good performance.', 'Simple to clean and maintain.'], ['It is noisier than I expected.', 'Installation took too long.', 'It feels less sturdy than it looks.']],
  Jewellery: [['Looks beautiful and elegant.', 'The shine and finishing are lovely.', 'Got many compliments at a family function.', 'Light and comfortable to wear.'], ['The polish started to fade quickly.', 'It is smaller than it looks in the photos.', 'The finishing is rough.']],
  'Watches and Sunglasses': [['Looks premium on the hand.', 'Stylish and light.', 'Exactly like the photos.', 'Good for gifting.'], ['It looks cheaper than in the photos.', 'It got scratched easily.', 'The finish could be better.']],
  Beauty: [['Suits my skin well.', 'A small amount is enough.', 'I can see a difference after two weeks.', 'Very pleasant fragrance.'], ['It did not suit me.', 'The effect does not last long.', 'The quantity is less than I expected.']],
  Groceries: [['Fresh and tasty.', 'Good packing and a long expiry date.', 'The whole family liked it.', 'Great flavour, will buy again.'], ['The taste is not that special.', 'The pack was a little damaged.', 'Costly for the quantity.']],
  'Home and Kitchen': [['Looks great at home.', 'Good quality material.', 'Very useful for everyday work.', 'Exactly as described.'], ['It is smaller than I imagined.', 'The material is not very strong.', 'The colour is a little different from the photo.']],
  Furniture: [['Sturdy and easy to put together.', 'Looks elegant in the room.', 'Very comfortable.', 'Good finish for the price.'], ['Putting it together was difficult.', 'There were a few scratches on it.', 'It wobbles slightly.']],
  'Toys and Games': [['My kids love it.', 'Keeps everyone busy for hours.', 'Good quality and safe to use.', 'Great as a birthday gift.'], ['It got boring quickly.', 'The plastic feels weak.', 'One part was missing.']],
  'Sports and Fitness': [['Good grip and strong material.', 'I use it every day for my workout.', 'Durable and easy to carry.', 'Good for beginners as well.'], ['It started to wear out within a month.', 'The size is smaller than expected.', 'The grip is not good.']],
  other: [['Good quality and works well.', 'Exactly as described.', 'Very useful product.', 'Well made and easy to use.'], ['The quality is average.', 'It looks different from the photos.', 'It did not last long.']],
};
const CLOSING = { good: ['Delivery was quick.', 'Packing was good.', 'Will buy again.', 'Totally satisfied.', 'Good value at this price.', ''], bad: ['The packing was fine.', 'Look at other options first.', 'Not worth the full price.', 'I expected more at this price.', ''] };

/** 3 to 14 reviews whose stars lean towards the target. A product gets the average and count of exactly these reviews. */
function reviewsFor(sku, department, target, productId, since) {
  const r = randomFor(`reviews:${sku}`);
  const count = 3 + Math.floor(r.next() ** 2 * 12);
  const mean = target || 3.4 + r.next() * 1.4;
  const [praise, complaints] = TALK[department] || TALK.other;
  const firstUser = r.int(0, 1999);
  return Array.from({ length: count }, (_, i) => {
    let rating = Math.round(mean + (r.next() + r.next() - 1) * 1.6);
    if (r.next() < 0.05) rating = r.int(1, 3);
    rating = Math.min(5, Math.max(1, rating));
    const a = r.int(0, praise.length - 1);
    const body = {
      5: [praise[a], praise[(a + 1) % praise.length], r.pick(CLOSING.good)], 4: [praise[a], r.pick(CLOSING.good)], 3: [praise[a], `But ${complaints[a % complaints.length].replace(/^(It|The|I|There|One|Putting|Installation|Costly)\b/, (w) => (w === 'I' ? w : w.toLowerCase()))}`],
      2: [r.pick(complaints), r.pick(CLOSING.bad)], 1: [complaints[a % complaints.length], complaints[(a + 1) % complaints.length], r.pick(CLOSING.bad)],
    }[rating];
    const who = randomFor(`reviewer:${firstUser + i}`);
    const at = new Date(since + r.next() * (Date.now() - since));
    return {
      _id: idFor(`review:${sku}:${i}`), product: productId, user: idFor(`reviewer:${firstUser + i}`), order: DEMO_ORDER, reviewerName: `${who.pick(FIRST)} ${who.pick(LETTERS)}.`,
      rating, title: r.pick(TITLES[rating]), comment: body.filter(Boolean).join(' '), status: 'approved', createdAt: at, updatedAt: at,
    };
  });
}
const summary = (reviews) => ({ ratingAverage: round2(reviews.reduce((sum, x) => sum + x.rating, 0) / reviews.length), ratingCount: reviews.length });

/** Inserts what is missing. Records that are already there are left as they are. */
async function insert(Model, docs) {
  if (!docs.length) return;
  const now = new Date();
  const ready = await Promise.all(docs.map(async (d) => {
    const doc = new Model(d);
    await doc.validate().catch((err) => { throw new Error(`${Model.modelName} ${d.sku || d.name || d._id}: ${err.message}`); });
    return { ...doc.toObject({ virtuals: false }), createdAt: d.createdAt || now, ...(Model.schema.path('updatedAt') && { updatedAt: d.updatedAt || d.createdAt || now }), __v: 0 };
  }));
  try {
    await Model.collection.insertMany(ready, { ordered: false });
  } catch (err) {
    const errors = [err.writeErrors ?? []].flat();
    if (!errors.length || errors.some((e) => e.code !== 11000)) throw err;
  }
}

async function addCategories(items) {
  const ids = new Map();
  const names = new Map();
  for (const item of items) names.set(item.t, (names.get(item.t) || new Map()).set(item.c, item.i[0]));
  let order = 0;
  for (const [department, children] of names) {
    order += 1;
    let parent = await Category.findOne({ name: department, parent: null });
    if (!parent) parent = await Category.create({ _id: idFor(`category:${department}`), name: department, slug: slugify(department), imageUrl: [...children.values()][0], sortOrder: order });
    for (const [name, imageUrl] of children) {
      const slug = slugify(name);
      const child = await Category.findOne({ name, parent: parent._id })
        || await Category.create({ _id: idFor(`category:${department}/${name}`), name, slug: (await Category.exists({ slug })) ? slugify(`${department} ${name}`) : slug, parent: parent._id, ancestors: [parent._id], imageUrl });
      ids.set(`${department}/${name}`, child._id);
    }
  }
  return ids;
}

/** Brands with a single product are left as a specification, which keeps the brand list usable. */
async function addBrands(items) {
  const count = new Map();
  for (const { b } of items) if (b) { const k = slugify(b); if (k) count.set(k, { name: count.get(k)?.name || b, n: (count.get(k)?.n || 0) + 1 }); }
  const have = await Brand.find().select('name slug createdAt').lean();
  const ids = new Map(have.flatMap((b) => [[slugify(b.name), b._id], [b.slug, b._id]]));
  // The API lists the newest brands first, so the biggest ones get the latest dates, just before the store's own.
  const before = Math.min(Date.now(), ...have.map((b) => +b.createdAt));
  const fresh = [...count].filter(([slug, b]) => b.n > 1 && !ids.has(slug)).sort((x, y) => y[1].n - x[1].n)
    .map(([slug, b], i) => ({ _id: idFor(`brand:${slug}`), name: b.name, slug, createdAt: new Date(before - (i + 1) * 1000) }));
  await insert(Brand, fresh);
  for (const b of fresh) ids.set(b.slug, b._id);
  return ids;
}

/** Turns one line of the data file into everything the store keeps about a product. */
function build(item, categories, brands) {
  const r = randomFor(`product:${item.s}`);
  const _id = idFor(`product:${item.s}`);
  const createdAt = new Date(Date.now() - DAY * (31 + r.next() * 330));
  const reviews = reviewsFor(item.s, item.t, item.r, _id, +createdAt);
  const brand = item.b && brands.get(slugify(item.b));
  const attributes = item.a.map(([name, value]) => ({ name, value }));
  if (item.b && !brand && attributes.length < 30 && !attributes.some((a) => /^brand/i.test(a.name))) attributes.unshift({ name: 'Brand', value: item.b });
  const sizes = sizesOf(item);
  const variants = sizes.map((size) => ({ _id: idFor(`variant:${item.s}:${size}`), product: _id, sku: `${item.s}-${size}`, attributes: [{ name: 'Size', value: size }], createdAt }));
  const rating = summary(reviews);
  const product = {
    _id, name: item.n, slug: `${slugify(item.n).slice(0, 120).replace(/-+$/, '')}-${slugify(item.s)}`, sku: item.s, shortDescription: item.h, description: item.d, category: categories.get(`${item.t}/${item.c}`), brand,
    images: item.i.map((url, i) => ({ url, alt: item.n, isPrimary: i === 0 })), attributes, keywords: item.k, price: item.p, compareAtPrice: item.m, taxRate: LOW_TAX[item.t] ?? 18,
    hasVariants: variants.length > 0, weightGrams: item.g > 0 && item.g < 1e7 ? item.g : 0, warranty: item.w, isReturnable: !NOT_RETURNABLE.includes(item.t) && !NOT_RETURNABLE.includes(item.c), returnWindowDays: RETURN_DAYS[item.t] ?? 10,
    isFeatured: item.i.length >= 4 && rating.ratingAverage >= 4.3 && r.next() < 0.02, status: 'active', ...rating, soldCount: rating.ratingCount * r.int(4, 30), createdAt,
  };
  const inventory = [];
  const movements = [];
  const soldOut = r.next() < 0.04;
  for (const variant of variants.length ? variants.map((v) => v._id) : [null]) {
    const row = { _id: idFor(`inventory:${_id}:${variant}`), product: _id, variant, onHand: soldOut ? 0 : r.int(variant ? 0 : 3, 120), createdAt };
    inventory.push(row);
    if (row.onHand) movements.push({ _id: idFor(`movement:${row._id}`), inventory: row._id, product: _id, variant, type: 'receipt', quantity: row.onHand, onHandAfter: row.onHand, reservedAfter: 0, reason: 'Opening stock', createdAt });
  }
  return { product, variants, inventory, movements, reviews };
}

/** Gives the store's earlier products some reviews too, unless customers have already written some. */
async function reviewOwnProducts() {
  const products = await Product.find({ status: 'active', ratingCount: 0 }).select('sku category createdAt').populate('category', 'name ancestors').lean();
  const names = new Map((await Category.find().select('name').lean()).map((c) => [String(c._id), c.name]));
  const reviewed = new Set((await ProductReview.distinct('product', { product: { $in: products.map((p) => p._id) } })).map(String));
  for (const p of products.filter((x) => !reviewed.has(String(x._id)))) {
    const reviews = reviewsFor(p.sku, names.get(String(p.category?.ancestors?.[0])) || p.category?.name, undefined, p._id, +p.createdAt);
    await insert(ProductReview, reviews);
    await Product.updateOne({ _id: p._id }, summary(reviews), { timestamps: false });
  }
  return products.length - reviewed.size;
}

const read = () => zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8').split('\n').map((line) => JSON.parse(line));

async function addCatalogue(items = read()) {
  const categories = await addCategories(items);
  const brands = await addBrands(items);
  const have = new Set((await Product.distinct('_id', { sku: /^(FK|AZ)-/ })).map(String));
  const todo = items.filter((item) => !have.has(String(idFor(`product:${item.s}`))));
  console.log(`${items.length} products in the file, ${todo.length} to add`);
  for (let i = 0; i < todo.length; i += BATCH) {
    const built = todo.slice(i, i + BATCH).map((item) => build(item, categories, brands));
    const all = (key) => built.flatMap((b) => b[key]);
    await Promise.all([insert(ProductVariant, all('variants')), insert(Inventory, all('inventory')), insert(StockMovement, all('movements')), insert(ProductReview, all('reviews'))]);
    // Last, so an interrupted run redoes this batch the next time.
    await insert(Product, all('product'));
    if ((i / BATCH) % 10 === 9) console.log(`${i + built.length} added`);
  }
  const own = await reviewOwnProducts();
  console.log(`Done. ${await Product.countDocuments({ status: 'active' })} active products, ${await ProductReview.countDocuments({ order: DEMO_ORDER })} demo reviews (${own} of the store's earlier products got some too)`);
}

async function removeCatalogue(items = read()) {
  const ids = items.map((item) => idFor(`product:${item.s}`));
  // Orders must keep a valid product, so anything that was ordered is only hidden.
  const ordered = new Set((await Order.distinct('items.product')).map(String));
  const kept = ids.filter((id) => ordered.has(String(id)));
  const gone = ids.filter((id) => !ordered.has(String(id)));
  const touched = await ProductReview.distinct('product', { order: DEMO_ORDER, product: { $nin: gone } });
  await ProductReview.deleteMany({ order: DEMO_ORDER });
  for (const _id of touched) {
    const real = await ProductReview.find({ product: _id, status: 'approved' }).select('rating').lean();
    await Product.updateOne({ _id }, real.length ? summary(real) : { ratingAverage: 0, ratingCount: 0 }, { timestamps: false });
  }
  await Product.updateMany({ _id: { $in: kept } }, { status: 'inactive' });
  const of = { product: { $in: gone } };
  await Promise.all([ProductVariant, Inventory, StockMovement, ProductReview, StockAlert].map((Model) => Model.deleteMany(of)));
  await Promise.all([Cart, Wishlist].map((Model) => Model.updateMany({ 'items.product': of.product }, { $pull: { items: of } })));
  await Product.deleteMany({ _id: of.product });
  const brandIds = [...new Set(items.filter((x) => x.b).map((x) => slugify(x.b)))].map((slug) => idFor(`brand:${slug}`));
  await Brand.deleteMany({ _id: { $in: brandIds, $nin: await Product.distinct('brand') } });
  const used = new Set((await Category.find({ _id: { $in: await Product.distinct('category') } }).lean()).flatMap((c) => [c._id, ...c.ancestors].map(String)));
  const children = [...new Set(items.map((x) => `${x.t}/${x.c}`))].map((x) => idFor(`category:${x}`)).filter((id) => !used.has(String(id)));
  await Category.deleteMany({ _id: { $in: children } });
  for (const name of new Set(items.map((x) => x.t))) {
    const _id = idFor(`category:${name}`);
    if (!used.has(String(_id)) && !(await Category.exists({ parent: _id }))) await Category.deleteOne({ _id });
  }
  console.log(`Demo catalogue removed: ${gone.length} products deleted, ${kept.length} hidden because they are part of an order`);
}

function assertNotLive() {
  const name = new URL(env.mongoUri).pathname.slice(1);
  if (env.isProd || /prod|live/i.test(name)) throw new Error('This catalogue has invented reviews and other companies\' photos, so it is not allowed in a live shop');
}

if (require.main === module) {
  Promise.resolve().then(assertNotLive).then(() => connectDb(env.mongoUri))
    .then(() => (process.argv.includes('--remove') ? removeCatalogue() : addCatalogue())).then(() => mongoose.disconnect())
    .catch((err) => { console.error(`Catalogue import failed: ${err.message}`); process.exit(1); });
}

module.exports = { addCatalogue, removeCatalogue };
