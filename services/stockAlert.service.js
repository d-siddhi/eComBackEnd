const { Inventory, Product, ProductVariant, StockAlert } = require('../models');
const { sameId } = require('../utils/helpers');
const { notify } = require('./notification.service');

/** What customers can buy now. No variant means any active option of the product. */
async function availableOf(product, variant = null) {
  const active = product.hasVariants ? await ProductVariant.distinct('_id', { product: product._id, status: 'active' }) : [null];
  const wanted = variant ? active.filter((id) => sameId(id, variant)) : active;
  const rows = await Inventory.find({ product: product._id, variant: { $in: wanted } });
  return rows.reduce((sum, r) => sum + Math.max(0, r.onHand - r.reserved), 0);
}

/** Tells everyone waiting for this product, once each. A failure never breaks the stock change that caused it. */
async function tellWaiting(productId) {
  try {
    const alerts = await StockAlert.find({ product: productId }).sort({ createdAt: 1 });
    if (!alerts.length) return;
    const product = await Product.findOne({ _id: productId, status: 'active' });
    if (!product) return;
    for (const alert of alerts) {
      if (!(await availableOf(product, alert.variant))) continue;
      // Whoever removes the alert sends the message, so two stock changes at once cannot send it twice.
      if (!(await StockAlert.findOneAndDelete({ _id: alert._id }))) continue;
      await notify(alert.user, {
        type: 'stock', title: `${product.name} is back in stock`, message: 'You asked us to tell you. Stock may be limited.', resourceType: 'product', resourceId: product._id,
      });
    }
  } catch (err) {
    console.error('Stock alerts failed:', err.message);
  }
}

module.exports = { availableOf, tellWaiting };
