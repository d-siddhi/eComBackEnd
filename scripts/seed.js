/** Creates the first super admin. Outside production it also adds sample catalogue data. Safe to run repeatedly. */
const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../config/env');
const { connectDb } = require('../config/db');
const m = require('../models');
const { hashPassword } = require('../services/auth.service');
const { recordMovement, ensureRow } = require('../services/inventory.service');

async function seedAdmin() {
  const email = (process.env.SEED_ADMIN_EMAIL || 'admin@example.com').toLowerCase();
  if (await m.User.exists({ email })) return console.log(`Super admin ${email} already exists`);
  const generated = !process.env.SEED_ADMIN_PASSWORD;
  const password = process.env.SEED_ADMIN_PASSWORD || `${crypto.randomBytes(9).toString('base64url')}7a`;
  await m.User.create({ firstName: 'Store', lastName: 'Admin', email, passwordHash: await hashPassword(password), roles: ['super_admin'], isEmailVerified: true });
  return console.log(`Super admin created: ${email}${generated ? ` / ${password}  (shown once, change it after signing in)` : ''}`);
}

async function seedSamples() {
  if (await m.Product.exists({})) return console.log('Products already exist; sample data skipped');
  const electronics = await m.Category.create({ name: 'Electronics', slug: 'electronics' });
  const phones = await m.Category.create({ name: 'Mobile Phones', slug: 'mobile-phones', parent: electronics._id, ancestors: [electronics._id] });
  const clothing = await m.Category.create({ name: 'Clothing', slug: 'clothing' });
  const acme = await m.Brand.create({ name: 'Acme', slug: 'acme' });

  const phone = await m.Product.create({
    name: 'Acme Phone One', slug: 'acme-phone-one', sku: 'PHONE-1', category: phones._id, brand: acme._id, price: 14999, compareAtPrice: 17999, taxRate: 18,
    shortDescription: '6.5 inch display, 128 GB', keywords: ['smartphone', 'mobile'], attributes: [{ name: 'Storage', value: '128 GB' }], weightGrams: 400, status: 'active', isFeatured: true,
  });
  await recordMovement({ product: phone._id, type: 'receipt', quantity: 25, reason: 'Opening stock' });

  const shirt = await m.Product.create({
    name: 'Cotton T-Shirt', slug: 'cotton-t-shirt', sku: 'TSHIRT', category: clothing._id, brand: acme._id, price: 499, compareAtPrice: 799, taxRate: 5,
    keywords: ['tshirt', 'tee'], weightGrams: 200, status: 'active', hasVariants: true,
  });
  await ensureRow(shirt._id);
  for (const size of ['S', 'M', 'L']) {
    const variant = await m.ProductVariant.create({ product: shirt._id, sku: `TSHIRT-${size}`, attributes: [{ name: 'Size', value: size }, { name: 'Colour', value: 'Blue' }] });
    await recordMovement({ product: shirt._id, variant: variant._id, type: 'receipt', quantity: 40, reason: 'Opening stock' });
  }

  const zone = await m.DeliveryZone.create({ name: 'All India', country: 'IN' });
  await m.ShippingMethod.create({ name: 'Standard', zones: [zone._id], baseCharge: 50, freeAbove: 999, minDays: 3, maxDays: 6 });
  await m.ShippingMethod.create({ name: 'Express', zones: [zone._id], baseCharge: 150, minDays: 1, maxDays: 2, codAvailable: false });
  const now = new Date();
  await m.Coupon.create({
    code: 'WELCOME10', description: '10% off your first order, up to 500', discountType: 'percentage', discountValue: 10, maxDiscount: 500, minOrderValue: 300,
    startsAt: now, endsAt: new Date(now.getTime() + 365 * 86400000),
  });
  return console.log('Sample catalogue, delivery options and coupon WELCOME10 created');
}

async function seed() {
  await m.Setting.current();
  await seedAdmin();
  if (!env.isProd) await seedSamples();
}

if (require.main === module) {
  connectDb(env.mongoUri).then(seed).then(() => mongoose.disconnect())
    .catch((err) => { console.error(`Seed failed: ${err.message}`); process.exit(1); });
}

module.exports = { seed };
