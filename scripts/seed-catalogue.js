/**
 * Fills a development store with a demo catalogue: shops, current products with HD photos, specifications and options, stock, ratings and reviews.
 *   npm run seed:catalogue                add everything (safe to run again, or to continue after a lost connection)
 *   npm run seed:catalogue -- --replace   first delete every product, brand and category in the store. Accounts and orders stay
 *   npm run seed:catalogue -- --remove    take the demo catalogue out again
 *
 * The products in data/catalogue.jsonl.gz are real listings, collected in December 2026 from the public product feeds of Indian
 * online shops and from Apple's specification pages. Photos load from those shops' image servers. The shops, reviews, stock and
 * sales figures are INVENTED by this script, and the brands, texts and photos belong to others, so it refuses to run on a live shop.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const mongoose = require('mongoose');
const env = require('../config/env');
const { connectDb } = require('../config/db');
const { round2, slugify } = require('../utils/helpers');
const { Brand, Cart, Category, Inventory, Order, Product, ProductReview, ProductVariant, Seller, StockAlert, StockMovement, User, Wishlist } = require('../models');
const { hashPassword } = require('../services/auth.service');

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

/** GST: clothes and shoes up to 2,500 rupees are taxed less. */
function taxOf({ t, c, p }) {
  if (c === 'Jewellery') return 3;
  if (t === 'Groceries') return 5;
  return ['Fashion', 'Footwear'].includes(t) && p <= 2500 ? 5 : 18;
}
const RETURN_DAYS = { 'Mobiles and Tablets': 7, 'Laptops and Computers': 7, 'Audio and Wearables': 7, 'TVs and Appliances': 7, Fashion: 14, Footwear: 14 };
const NOT_RETURNABLE = ['Groceries', 'Beauty and Personal Care', 'Pet Food'];

const FIRST = 'Aarav Aditi Akash Amit Ananya Anjali Arjun Bhavna Chetan Deepak Divya Farhan Gaurav Harpreet Imran Isha Karan Kavya Kiran Lakshmi Manish Meera Mohit Naveen Neha Nikhil Pooja Priya Rahul Rajesh Ravi Ritu Rohan Sachin Sana Sandeep Shreya Sneha Sunil Suresh Swati Tanvi Uma Varun Vikram Vinay Yash Zoya'.split(' ');
const LETTERS = 'ABCDGHIJKLMNPRSTV'.split('');
const TITLES = {
  5: ['Excellent product', 'Worth every rupee', 'Loved it', 'Highly recommended', 'Terrific purchase', 'Must buy', 'Just wow', 'Perfect'],
  4: ['Very good', 'Good quality product', 'Value for money', 'Pretty good', 'Happy with it', 'Nice product'],
  3: ['Decent product', 'Just okay', 'Fair', 'Does the job', 'Average'], 2: ['Not up to the mark', 'Expected better', 'Below average', 'Could be better'], 1: ['Very disappointed', 'Not recommended', 'Waste of money', 'Poor quality'],
};
// What buyers talk about in each department, or category where it differs: [praise, complaints].
const TALK = {
  'Mobiles and Tablets': [['The display is bright and very smooth to scroll.', 'Photos come out sharp, even in low light.', 'Battery easily lasts a full day of heavy use.', 'No lag while gaming or switching apps.', 'Feels premium in the hand.', 'Call quality and network reception are excellent.', 'Setting it up and moving my data took only a few minutes.'], ['It gets slightly warm while charging.', 'The battery drains faster than I expected with 5G on.', 'I wish a charger was included in the box.']],
  'Mobile Cases and Covers': [['Fits perfectly and all the buttons are easy to press.', 'Good grip and it does not feel bulky.', 'It survived a couple of drops without a mark on the phone.', 'The camera cutout is precise.', 'Looks exactly like the photos.'], ['It picks up fingerprints easily.', 'The edges feel a little sharp.', 'It adds more weight than I expected.']],
  'Chargers and Power Banks': [['Charges my phone very quickly.', 'Compact enough for daily travel.', 'It stays cool while charging.', 'Build quality feels solid.', 'It works with all my devices.'], ['It is a bit heavy to carry.', 'It takes long to charge fully.', 'The cable could have been longer.']],
  'Laptops and Computers': [['Fast and quiet, even with many programs open.', 'The build quality is excellent.', 'Setup was simple and everything worked the first time.', 'Great value for the specifications.', 'I use it daily for work and it has been reliable.', 'Handles editing and gaming comfortably.'], ['It runs warm under heavy load.', 'The instructions could be clearer.', 'It is heavier than I expected.']],
  'Audio and Wearables': [['The sound is clear with good bass.', 'Comfortable to wear for hours.', 'Connects to my phone instantly.', 'Battery backup is as promised.', 'Looks stylish and feels well made.', 'The controls are easy to use.'], ['The microphone struggles in noisy places.', 'The companion app needs improvement.', 'Bluetooth dropped a few times.']],
  'TVs and Appliances': [['Works quietly and does the job very well.', 'Easy to use for everyone at home.', 'Solid build and a premium finish.', 'It has made daily work much easier.', 'Simple to clean and maintain.', 'Installation was quick and the technician was helpful.'], ['It is noisier than I expected.', 'Installation was delayed by two days.', 'The power cord is short.']],
  Televisions: [['The picture quality is stunning, especially in 4K.', 'The sound is clear and loud enough for the living room.', 'Apps open quickly and the remote is easy to use.', 'Slim bezels make it look premium on the wall.', 'Installation was quick and the technician was helpful.'], ['The sound is average without a soundbar.', 'It takes a while to start.', 'Wall mounting was charged separately.']],
  Fashion: [['The fabric is soft and comfortable.', 'Fits just as expected.', 'The colour is the same as in the photos.', 'Stitching is neat and it held up well after washing.', 'Got many compliments when I wore it.', 'Perfect for both office and outings.'], ['The fabric is thinner than I expected.', 'The colour faded a little after the first wash.', 'The fitting is a bit loose.']],
  Footwear: [['Very comfortable, even after walking all day.', 'Light and well cushioned.', 'The size was right.', 'Good grip on wet floors.', 'They look even better in person.', 'No shoe bites at all.'], ['They feel tight for the first few days.', 'They get dirty easily.', 'The insole could be softer.']],
  'Bags and Luggage': [['Spacious and very well organised.', 'The wheels and zips move smoothly.', 'Survived airport handling without a scratch.', 'Looks premium and feels sturdy.', 'Light even when fully packed.', 'My laptop fits safely inside.'], ['It scratches more easily than I expected.', 'The inner pockets are small.', 'There was a slight smell for the first few days.']],
  'Beauty and Personal Care': [['Suits my skin well and does not feel sticky.', 'A small amount is enough.', 'I can see a difference after two weeks.', 'Mild and pleasant fragrance.', 'The packaging is neat and easy to use.', 'I have already ordered it again.'], ['It did not suit me.', 'The effect does not last long.', 'The quantity is less than I expected.']],
  'Home and Kitchen': [['Looks elegant on the table.', 'Good quality material and finish.', 'Very useful for everyday cooking and serving.', 'Exactly as described.', 'Easy to clean.', 'Arrived safely with careful packing.'], ['It is smaller than I imagined.', 'The colour is a little different from the photo.', 'The lid could fit better.']],
  Furniture: [['Sturdy and easy to put together.', 'Looks elegant in the room.', 'Very comfortable.', 'Good finish for the price.', 'All the parts and screws were included.', 'My back pain has reduced since I started using it.'], ['Putting it together was difficult.', 'There was a small scratch on one side.', 'Delivery took longer than promised.']],
  Groceries: [['Fresh and tasty.', 'Good packing and a long expiry date.', 'The whole family liked it.', 'Great flavour, will buy again.', 'A healthy option for evening snacks.', 'The aroma is wonderful.'], ['The taste is not that special.', 'The pack was a little damaged.', 'Costly for the quantity.']],
  'Sports and Fitness': [['Good grip and strong material.', 'I use it every day for my workout.', 'Durable and easy to carry.', 'Good for beginners as well.', 'Feels like professional quality.'], ['It started to wear out within a month.', 'The size is smaller than expected.', 'The grip could be better.']],
  'Toys and Games': [['My kids love it.', 'Keeps everyone busy for hours.', 'Good quality and safe to use.', 'Great as a birthday gift.', 'Fun and educational at the same time.'], ['It got boring quickly.', 'The instructions were hard to follow for a child.', 'One part was missing.']],
  'Watches and Jewellery': [['Looks premium and elegant.', 'Light and comfortable to wear.', 'Exactly like the photos.', 'Beautiful packing, perfect for gifting.', 'Goes well with both formal and casual outfits.'], ['It is smaller than it looks in the photos.', 'It got scratched easily.', 'The clasp is a little stiff.']],
  'Musical Instruments': [['The tone is rich and it stays in tune.', 'Very comfortable to play.', 'Great finish and build quality.', 'Perfect for home practice and small gigs.'], ['It needed a setup before playing.', 'The strings should be changed on arrival.', 'No bag is included.']],
  'Pet Supplies': [['My pet loves it.', 'Good quality and safe material.', 'Easy to clean.', 'My vet recommended it too.'], ['My pet was not interested in it.', 'The size runs small.', 'It is a little costly.']],
  other: [['Good quality and works well.', 'Exactly as described.', 'Very useful product.', 'Well made and easy to use.'], ['The quality is average.', 'It looks different from the photos.', 'It did not last long.']],
};
const CLOSING = { good: ['Delivery was quick.', 'Packing was good.', 'Will buy again.', 'Totally satisfied.', 'Good value at this price.', ''], bad: ['The packing was fine.', 'Look at other options first.', 'Not worth the full price.', 'I expected more at this price.', ''] };

/** 4 to 18 reviews. A product gets the average and count of exactly these reviews. */
function reviewsFor(sku, topics, productId, since) {
  const r = randomFor(`reviews:${sku}`);
  const count = 4 + Math.floor(r.next() ** 1.5 * 15);
  const mean = 3.8 + r.next() * 0.9;
  const [praise, complaints] = topics.map((x) => TALK[x]).find(Boolean) || TALK.other;
  const firstUser = r.int(0, 1999);
  return Array.from({ length: count }, (_, i) => {
    let rating = Math.round(mean + (r.next() + r.next() - 1) * 1.6);
    if (r.next() < 0.05) rating = r.int(1, 3);
    rating = Math.min(5, Math.max(1, rating));
    const a = r.int(0, praise.length - 1);
    const body = {
      5: [praise[a], praise[(a + 1) % praise.length], r.pick(CLOSING.good)], 4: [praise[a], r.pick(CLOSING.good)], 3: [praise[a], `But ${complaints[a % complaints.length].replace(/^(?!I |Bluetooth)./, (x) => x.toLowerCase())}`],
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

// Fictional shops: [name, city, what they sell, departments].
const SHOPS = [
  ['Rangoli Fashion House', 'Jaipur', 'Everyday and festive clothing for the whole family.', ['Fashion']], ['Urban Thread Co.', 'Bengaluru', 'Modern casual wear at fair prices.', ['Fashion']],
  ['Silk Route Styles', 'Surat', 'Clothing straight from the textile city.', ['Fashion']], ['Little Star Kids Store', 'Lucknow', 'Toys, crafts and learning games for little ones.', ['Toys and Games']],
  ['Swarna Jewels', 'Hyderabad', 'Elegant jewellery and watches for every occasion.', ['Watches and Jewellery']], ['Moti Mahal Ornaments', 'Kolkata', 'Rings, necklaces, bracelets and watches.', ['Watches and Jewellery']],
  ['Step Right Footwear', 'Agra', 'Comfortable shoes and sturdy bags.', ['Footwear', 'Bags and Luggage']], ['Trail and Town', 'Chandigarh', 'Shoes and bags for work and travel.', ['Footwear', 'Bags and Luggage']],
  ['TechBazaar India', 'Bengaluru', 'Phones, laptops and audio.', ['Mobiles and Tablets', 'Laptops and Computers', 'Audio and Wearables']], ['Digital Dukaan', 'Delhi', 'Phones, tablets and accessories.', ['Mobiles and Tablets', 'Audio and Wearables']],
  ['Circuit Corner', 'Pune', 'Computers, components and gaming gear.', ['Laptops and Computers']], ['HomeEase Appliances', 'Chennai', 'TVs and appliances for a simpler home.', ['TVs and Appliances']],
  ['Ghar Sansar', 'Ahmedabad', 'Kitchenware, decor and furnishing.', ['Home and Kitchen']], ['The Copper Kettle', 'Moradabad', 'Cookware and things for the table.', ['Home and Kitchen']],
  ['WoodCraft Living', 'Jodhpur', 'Furniture for every room.', ['Furniture']], ['Glow and Grace Beauty', 'Mumbai', 'Skin care, make-up and perfumes.', ['Beauty and Personal Care']], ['Nature Kiss Care', 'Kochi', 'Gentle beauty and grooming products.', ['Beauty and Personal Care']],
  ['Annapurna Foods', 'Indore', 'Snacks, dry fruits, tea and coffee.', ['Groceries']], ['Playful Panda Toys', 'Noida', 'Toys, puzzles and games.', ['Toys and Games']], ['Game Adda', 'Gurugram', 'Gaming keyboards, mice, monitors and components.', ['Laptops and Computers']],
  ['FitIndia Sports Hub', 'Meerut', 'Sports, fitness and outdoor gear.', ['Sports and Fitness']], ['TimeKeepers', 'Mumbai', 'Watches for every wrist.', ['Watches and Jewellery']],
  ['AutoCare Junction', 'Ludhiana', 'Fans, coolers and home appliances.', ['TVs and Appliances']], ['Sargam Music and More', 'Varanasi', 'Musical instruments and pet supplies.', ['Musical Instruments', 'Pet Supplies']],
].map(([shopName, city, description, departments]) => ({ shopName, city, description, departments, user: idFor(`shop:${shopName}`), email: `${slugify(shopName)}@example.com` }));

/** Adds the shops and gives them their departments' products. One product in ten stays the store's own. */
async function addShops(items) {
  const missing = [];
  for (const shop of SHOPS) if (!(await Seller.exists({ user: shop.user }))) missing.push(shop);
  if (missing.length) {
    const password = `${crypto.randomBytes(9).toString('base64url')}7a`;
    const passwordHash = await hashPassword(password);
    const createdAt = new Date(Date.now() - 400 * DAY);
    await insert(User, missing.map((x) => ({ _id: x.user, firstName: x.shopName, email: x.email, passwordHash, roles: ['user', 'seller'], isEmailVerified: true, createdAt })));
    await insert(Seller, missing.map((x) => ({ _id: idFor(`seller:${x.shopName}`), user: x.user, shopName: x.shopName, description: x.description, city: x.city, phone: `+91 90000010${String(SHOPS.indexOf(x)).padStart(2, '0')}`, status: 'approved', decidedAt: createdAt, createdAt })));
    console.log(`${missing.length} shops added. Sign in with an address such as ${missing[0].email}, password ${password}  (shown once)`);
  }
  const open = new Set((await Seller.distinct('user', { status: 'approved' })).map(String));
  const products = new Map();
  for (const item of items) {
    const r = randomFor(`shop:${item.s}`);
    const choices = SHOPS.filter((x) => x.departments.includes(item.t));
    if (!choices.length || r.next() < 0.1) continue;
    const { user } = r.pick(choices);
    if (open.has(String(user))) products.set(user, [...(products.get(user) || []), idFor(`product:${item.s}`)]);
  }
  for (const [seller, ids] of products) await Product.updateMany({ _id: { $in: ids }, seller: null }, { seller }, { timestamps: false });
}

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
    // One that was hidden with an older catalogue comes back.
    if (parent?.status === 'inactive') await Category.updateOne({ _id: parent._id }, { status: 'active', sortOrder: order });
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

async function addBrands(items) {
  const count = new Map();
  for (const { b } of items) if (b) { const k = slugify(b); if (k) count.set(k, { name: count.get(k)?.name || b, n: (count.get(k)?.n || 0) + 1 }); }
  const have = await Brand.find().select('name slug createdAt').lean();
  const ids = new Map(have.flatMap((b) => [[slugify(b.name), b._id], [b.slug, b._id]]));
  // The API lists the newest brands first, so the biggest ones get the latest dates, just before the store's own.
  const before = Math.min(Date.now(), ...have.map((b) => +b.createdAt));
  const fresh = [...count].filter(([slug, b]) => !ids.has(slug)).sort((x, y) => y[1].n - x[1].n)
    .map(([slug, b], i) => ({ _id: idFor(`brand:${slug}`), name: b.name, slug, createdAt: new Date(before - (i + 1) * 1000) }));
  await insert(Brand, fresh);
  for (const b of fresh) ids.set(b.slug, b._id);
  return ids;
}

/** Turns one line of the data file into everything the store keeps about a product. */
function build(item, categories, brands) {
  const r = randomFor(`product:${item.s}`);
  const _id = idFor(`product:${item.s}`);
  const createdAt = new Date(Math.min(Date.parse(item.at) || Infinity, Date.now() - DAY * (3 + r.next() * 60)));
  const reviews = reviewsFor(item.s, [item.c, item.t], _id, Math.max(+createdAt, Date.now() - DAY * 300));
  const brand = item.b && brands.get(slugify(item.b));
  const attributes = item.a.map(([name, value]) => ({ name, value }));
  const variants = (item.v || []).map((v, i) => ({
    _id: idFor(`variant:${item.s}:${v.a.map((x) => x[1]).join('/')}`), product: _id, sku: `${item.s}-${i + 1}`, attributes: v.a.map(([name, value]) => ({ name, value })), price: v.p, compareAtPrice: v.m, imageUrl: v.i, createdAt,
  }));
  const rating = summary(reviews);
  const product = {
    _id, name: item.n, slug: `${slugify(item.n).slice(0, 120).replace(/-+$/, '')}-${slugify(item.s)}`, sku: item.s, shortDescription: item.h, description: item.d, category: categories.get(`${item.t}/${item.c}`), brand,
    images: item.i.map((url, i) => ({ url, alt: item.n, isPrimary: i === 0 })), attributes, keywords: item.k, price: item.p, compareAtPrice: item.m, taxRate: taxOf(item),
    hasVariants: variants.length > 0, weightGrams: item.g > 0 && item.g < 1e7 ? item.g : 0, warranty: item.w, isReturnable: !NOT_RETURNABLE.includes(item.t) && !NOT_RETURNABLE.includes(item.c), returnWindowDays: RETURN_DAYS[item.t] ?? 10,
    isFeatured: Boolean(item.f), status: 'active', ...rating, soldCount: rating.ratingCount * r.int(4, 30), createdAt,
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

/** Empties the shelves for a new catalogue. Accounts, shops, orders and payments stay, and so does anything an order needs. */
async function clearProducts() {
  const kept = await Order.distinct('items.product');
  const others = { product: { $nin: kept } };
  await Promise.all([ProductVariant, Inventory, StockMovement, StockAlert].map((Model) => Model.deleteMany(others)));
  await ProductReview.deleteMany({ $or: [others, { order: DEMO_ORDER }] });
  await Promise.all([Cart, Wishlist].map((Model) => Model.updateMany({}, { $pull: { items: {} } })));
  await User.updateMany({}, { recentlyViewed: [] }, { timestamps: false });
  const { deletedCount } = await Product.deleteMany({ _id: others.product });
  await Product.updateMany({}, { status: 'inactive' });
  await Brand.deleteMany({ _id: { $nin: await Product.distinct('brand') } });
  const used = await Category.find({ _id: { $in: await Product.distinct('category') } }).lean();
  await Category.deleteMany({ _id: { $nin: used.flatMap((c) => [c._id, ...c.ancestors]) } });
  await Category.updateMany({}, { status: 'inactive' });
  console.log(`${deletedCount} products deleted, ${kept.length} hidden because they are part of an order`);
}

const read = () => zlib.gunzipSync(fs.readFileSync(FILE)).toString('utf8').split('\n').map((line) => JSON.parse(line));

async function addCatalogue(items = read()) {
  const categories = await addCategories(items);
  const brands = await addBrands(items);
  const have = new Set((await Product.distinct('_id', { sku: /^NX-/ })).map(String));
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
  await addShops(items);
  console.log(`Done. ${await Product.countDocuments({ status: 'active' })} active products, ${await ProductReview.countDocuments({ order: DEMO_ORDER })} demo reviews`);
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
  const selling = [...await Product.distinct('seller'), ...await Order.distinct('items.seller')];
  const closed = SHOPS.map((x) => x.user).filter((id) => !selling.some((x) => String(x) === String(id)));
  await Seller.deleteMany({ user: { $in: closed } });
  await User.deleteMany({ _id: { $in: closed } });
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
  if (env.isProd || /prod|live/i.test(name)) throw new Error('This catalogue has invented shops and reviews and other companies\' photos, so it is not allowed in a live shop');
}

if (require.main === module) {
  Promise.resolve().then(assertNotLive).then(() => connectDb(env.mongoUri))
    .then(() => (process.argv.includes('--replace') ? clearProducts() : null))
    .then(() => (process.argv.includes('--remove') ? removeCatalogue() : addCatalogue())).then(() => mongoose.disconnect())
    .catch((err) => { console.error(`Catalogue import failed: ${err.message}`); process.exit(1); });
}

module.exports = { addCatalogue, clearProducts, removeCatalogue };
