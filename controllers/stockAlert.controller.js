const ApiError = require('../utils/ApiError');
const { Product, ProductVariant, StockAlert } = require('../models');
const { availableOf } = require('../services/stockAlert.service');

const MAX_ALERTS = 100;

async function mine(req) {
  const alerts = await StockAlert.find({ user: req.user._id }).sort({ createdAt: -1 })
    .populate('product', 'name slug images status').populate('variant', 'attributes').lean();
  return alerts.filter((a) => a.product).map(({ _id, product, variant }) => ({
    _id, product: { id: product._id, name: product.name, slug: product.slug, imageUrl: (product.images.find((i) => i.isPrimary) || product.images[0])?.url },
    variant: variant && { id: variant._id, attributes: variant.attributes },
  }));
}

module.exports = {
  async listStockAlerts(req, res) {
    res.json({ success: true, data: await mine(req) });
  },
  async createStockAlert(req, res) {
    const { product: productId, variant = null } = req.body;
    const product = await Product.findOne({ _id: productId, status: 'active' });
    if (!product || (variant && !(await ProductVariant.exists({ _id: variant, product: productId, status: 'active' })))) throw ApiError.notFound('Product');
    const key = { user: req.user._id, product: productId, variant };
    if (!(await StockAlert.exists(key)) && await StockAlert.countDocuments({ user: req.user._id }) >= MAX_ALERTS) {
      throw ApiError.conflict('You are waiting for too many products. Remove some first.', 'TOO_MANY_ALERTS');
    }
    await StockAlert.updateOne(key, {}, { upsert: true });
    // Checked after saving, so stock that arrives in between is not missed.
    if (await availableOf(product, variant)) {
      await StockAlert.deleteOne(key);
      throw ApiError.conflict('This is in stock now', 'IN_STOCK');
    }
    res.status(201).json({ success: true, data: await mine(req) });
  },
  async removeStockAlert(req, res) {
    const removed = await StockAlert.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!removed) throw ApiError.notFound('Alert');
    res.json({ success: true, data: await mine(req) });
  },
};
