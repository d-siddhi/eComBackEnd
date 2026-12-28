const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, round2, sameId } = require('../utils/helpers');
const { ROLES, ADMINISTRATOR_ROLES, can } = require('../config/rbac');
const { Inventory, Order, Product, Seller, User } = require('../models');
const catalogue = require('../services/catalogue.service');
const { notify } = require('../services/notification.service');

// Statuses each decision may start from.
const DECISIONS = { approved: ['pending', 'rejected', 'suspended'], rejected: ['pending'], suspended: ['approved'] };
const MESSAGES = { approved: 'Your shop is approved. You can start selling.', rejected: 'Your seller application was not approved', suspended: 'Your shop has been suspended' };

/** Only this seller's lines. The buyer's name, contact details and other items stay private. */
function saleView(order, sellerId) {
  const items = order.items.filter((i) => sameId(i.seller, sellerId))
    .map((i) => ({ _id: i._id, product: i.product, name: i.name, sku: i.sku, attributes: i.attributes, imageUrl: i.imageUrl, quantity: i.quantity, lineTotal: i.lineTotal }));
  return {
    _id: order._id, orderNumber: order.orderNumber, status: order.status, paymentStatus: order.paymentStatus, createdAt: order.createdAt, currency: order.currency,
    city: order.shippingAddress.city, state: order.shippingAddress.state, items, total: round2(items.reduce((s, i) => s + i.lineTotal, 0)),
  };
}

module.exports = {
  /** What anyone may know about a shop. Contact and tax details stay private. */
  async getShop(req, res) {
    const shop = await Seller.findOne({ user: req.params.id, status: 'approved' }).select('user shopName description city createdAt').lean();
    if (!shop) throw ApiError.notFound('Shop');
    res.json({ success: true, data: { seller: shop.user, shopName: shop.shopName, description: shop.description, city: shop.city, since: shop.createdAt } });
  },
  async getMyShop(req, res) {
    const shop = await Seller.findOne({ user: req.user._id }).select('-decidedBy');
    res.json({ success: true, data: shop });
  },
  async applyToSell(req, res) {
    if (can(req.user, 'admin.access')) throw ApiError.conflict('Staff accounts cannot also sell. Use a separate account.', 'NOT_ALLOWED');
    const existing = await Seller.findOne({ user: req.user._id });
    if (existing && existing.status !== 'rejected') throw ApiError.conflict('You have already applied', 'ALREADY_APPLIED');
    const shop = existing || new Seller({ user: req.user._id });
    shop.set({ ...req.body, status: 'pending', decisionNote: undefined });
    await shop.save();
    await audit(req, 'seller.apply', 'Seller', shop._id);
    res.status(201).json({ success: true, data: shop });
  },
  async updateMyShop(req, res) {
    const shop = await Seller.findOne({ user: req.user._id, status: 'approved' });
    if (!shop) throw ApiError.notFound('Shop');
    shop.set(req.body);
    await shop.save();
    await audit(req, 'seller.update', 'Seller', shop._id, { changes: req.body });
    res.json({ success: true, data: shop });
  },
  async getMySummary(req, res) {
    const seller = req.user._id;
    const since = new Date(Date.now() - 30 * 86400000);
    const [byStatus, ids, openOrders, [sales]] = await Promise.all([
      Product.aggregate([{ $match: { seller } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Product.distinct('_id', { seller }),
      Order.countDocuments({ 'items.seller': seller, status: { $in: ['placed', 'confirmed', 'processing', 'packed'] } }),
      Order.aggregate([
        { $match: { 'items.seller': seller, createdAt: { $gte: since }, status: { $nin: ['cancelled', 'returned'] } } },
        { $unwind: '$items' }, { $match: { 'items.seller': seller } },
        { $group: { _id: null, units: { $sum: '$items.quantity' }, value: { $sum: '$items.lineTotal' }, orders: { $addToSet: '$_id' } } },
      ]),
    ]);
    const rows = await Inventory.find({ product: { $in: ids } }).populate('product', 'hasVariants').lean();
    // A product with options keeps an unused row of its own, which must not count as low stock.
    const lowStock = rows.filter((r) => (r.variant || !r.product.hasVariants) && r.onHand - r.reserved <= r.lowStockThreshold).length;
    res.json({
      success: true,
      data: {
        products: Object.fromEntries(byStatus.map((p) => [p._id, p.count])), openOrders, lowStock,
        last30Days: { orders: sales?.orders.length || 0, units: sales?.units || 0, value: round2(sales?.value || 0) },
      },
    });
  },
  async listMyProducts(req, res) {
    res.json(await catalogue.searchProducts(req.q, { staff: true, seller: req.user._id }));
  },
  async listMySales(req, res) {
    const page = await paginate(Order, { 'items.seller': req.user._id, ...(req.q.status && { status: req.q.status }) }, req.q);
    res.json({ ...page, data: page.data.map((o) => saleView(o, req.user._id)) });
  },

  async listSellers(req, res) {
    res.json(await paginate(Seller, req.q.status ? { status: req.q.status } : {}, req.q, { populate: { path: 'user', select: 'firstName lastName email accountStatus' } }));
  },
  async decideSeller(req, res) {
    const { decision, note } = req.body;
    const shop = await Seller.findById(req.params.id);
    if (!shop) throw ApiError.notFound('Seller');
    if (sameId(shop.user, req.user)) throw ApiError.forbidden('Someone else must decide on your own shop');
    if (decision === 'approved' && await User.exists({ _id: shop.user, roles: { $in: ADMINISTRATOR_ROLES } })) throw ApiError.conflict('Administrators cannot also be sellers', 'NOT_ALLOWED');
    const updated = await Seller.findOneAndUpdate({ _id: shop._id, status: { $in: DECISIONS[decision] } },
      { status: decision, decisionNote: note, decidedBy: req.user._id, decidedAt: new Date() }, { returnDocument: 'after' });
    if (!updated) throw ApiError.conflict(`A shop that is ${shop.status} cannot become ${decision}`, 'INVALID_STATUS');
    if (decision === 'approved') await User.updateOne({ _id: shop.user }, { $addToSet: { roles: ROLES.SELLER } });
    if (decision === 'suspended') {
      await User.updateOne({ _id: shop.user }, { $pull: { roles: ROLES.SELLER } });
      // Nobody could manage them, so they leave the store until the seller is back and lists them again.
      await Product.updateMany({ seller: shop.user, status: 'active' }, { status: 'inactive' });
    }
    await audit(req, `seller.${decision}`, 'Seller', shop._id, { reason: note, changes: { from: shop.status, to: decision } });
    notify(shop.user, { type: 'seller', title: MESSAGES[decision], message: note, resourceType: 'seller', resourceId: shop._id });
    res.json({ success: true, data: updated });
  },
};
