const ApiError = require('../utils/ApiError');
const { Inventory, StockMovement, Product, ProductVariant } = require('../models');
const { tellWaiting } = require('./stockAlert.service');

const key = (i) => ({ product: i.product?._id ?? i.product, variant: i.variant?._id ?? i.variant ?? null });

const ensureRow = (product, variant = null) => Inventory.updateOne({ product, variant }, {}, { upsert: true, setDefaultsOnInsert: true });

/**
 * Every stock change goes through here. The guard and the change run as one atomic
 * MongoDB update, so concurrent requests cannot oversell. Returns null if the guard fails.
 */
async function change(item, { inc, guard, type, quantity, ...meta }) {
  const row = await Inventory.findOneAndUpdate({ ...key(item), ...(guard && { $expr: guard }) }, { $inc: inc }, { returnDocument: 'after' });
  if (!row) return null;
  const movement = await StockMovement.create({
    inventory: row._id, ...key(item), type, quantity, onHandAfter: row.onHand, reservedAfter: row.reserved, ...meta,
  });
  const gained = (inc.onHand || 0) - (inc.reserved || 0);
  const available = row.onHand - row.reserved;
  if (available > 0 && available - gained <= 0) await tellWaiting(row.product);
  return { inventory: row, movement };
}

const reserve = (item, meta) => change(item, {
  inc: { reserved: item.quantity }, guard: { $gte: [{ $subtract: ['$onHand', '$reserved'] }, item.quantity] },
  type: 'reserve', quantity: item.quantity, ...meta,
});
const release = (item, meta) => change(item, {
  inc: { reserved: -item.quantity }, guard: { $gte: ['$reserved', item.quantity] }, type: 'release', quantity: item.quantity, ...meta,
});
const consume = (item, meta) => change(item, {
  inc: { onHand: -item.quantity, reserved: -item.quantity },
  guard: { $and: [{ $gte: ['$reserved', item.quantity] }, { $gte: ['$onHand', item.quantity] }] },
  type: 'sale', quantity: -item.quantity, ...meta,
});

/** Reserves all items or none. */
async function reserveAll(items, meta) {
  const done = [];
  try {
    for (const item of items) {
      if (!(await reserve(item, meta))) throw ApiError.conflict(`Not enough stock for ${item.name}`, 'INSUFFICIENT_STOCK', { sku: item.sku });
      done.push(item);
    }
  } catch (err) {
    await releaseAll(done, { ...meta, reason: 'Reservation rolled back' });
    throw err;
  }
}

async function releaseAll(items, meta) {
  for (const item of items) {
    if (!(await release(item, meta))) console.error(`Could not release stock for ${item.sku}`, meta);
  }
}

async function consumeAll(items, meta) {
  for (const item of items) {
    if (!(await consume(item, meta))) console.error(`Could not deduct reserved stock for ${item.sku}`, meta);
    await Product.updateOne({ _id: item.product }, { $inc: { soldCount: item.quantity } });
  }
}

/** Manual movement by staff. Quantity is signed only for adjustments. */
async function recordMovement({ product, variant = null, type, quantity, ...meta }) {
  const doc = await Product.findById(product);
  if (!doc) throw ApiError.notFound('Product');
  if (doc.hasVariants && !variant) throw ApiError.badRequest('This product has variants; specify which one', 'VARIANT_REQUIRED');
  if (variant && !(await ProductVariant.exists({ _id: variant, product }))) throw ApiError.badRequest('Variant does not belong to this product', 'INVALID_VARIANT');
  if (type !== 'adjustment' && quantity < 0) throw ApiError.badRequest('Quantity must be positive for this movement type', 'VALIDATION_ERROR');

  await ensureRow(product, variant);
  const delta = type === 'damage' ? -quantity : quantity;
  const result = await change({ product, variant }, {
    inc: { onHand: delta },
    guard: delta < 0 ? { $gte: [{ $add: ['$onHand', delta] }, '$reserved'] } : undefined,
    type, quantity: delta, ...meta,
  });
  if (!result) throw ApiError.conflict('This would reduce stock below the quantity reserved for orders', 'INSUFFICIENT_STOCK');
  return result;
}

module.exports = { ensureRow, reserveAll, releaseAll, consumeAll, recordMovement };
