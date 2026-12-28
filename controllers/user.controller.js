const { permissionsOf } = require('../config/rbac');
const ApiError = require('../utils/ApiError');
const { paginate, sameId } = require('../utils/helpers');
const { User, Address, Order, Wishlist, Product, Notification } = require('../models');

async function ownAddress(req) {
  const address = await Address.findOne({ _id: req.params.id, user: req.user._id });
  if (!address) throw ApiError.notFound('Address');
  return address;
}
const clearOtherDefaults = (a) => Address.updateMany({ user: a.user, _id: { $ne: a._id } }, { isDefault: false });

module.exports = {
  async getMyProfile(req, res) {
    const { recentlyViewed, __v, ...profile } = req.user.toObject();
    res.json({ success: true, data: { ...profile, permissions: permissionsOf(profile.roles) } });
  },
  async updateMyProfile(req, res) {
    req.user.set(req.body);
    await req.user.save();
    const { recentlyViewed, __v, passwordHash, ...profile } = req.user.toObject();
    res.json({ success: true, data: profile });
  },
  async getMyDashboard(req, res) {
    const ids = req.user.recentlyViewed.map((r) => r.product);
    const [recentOrders, wishlist, products, unreadNotifications] = await Promise.all([
      Order.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(5).select('orderNumber status paymentStatus totals.grandTotal currency createdAt'),
      Wishlist.findOne({ user: req.user._id }),
      Product.find({ _id: { $in: ids }, status: 'active' }).select('name slug price images'),
      Notification.countDocuments({ user: req.user._id, readAt: null }),
    ]);
    const recentlyViewed = ids.map((id) => products.find((p) => sameId(p, id))).filter(Boolean);
    res.json({ success: true, data: { recentOrders, savedItemCount: wishlist?.items.length || 0, recentlyViewed, unreadNotifications } });
  },
  async recordViewedProduct(req, res) {
    const product = req.body.product;
    if (!(await Product.exists({ _id: product, status: 'active' }))) throw ApiError.notFound('Product');
    await User.updateOne({ _id: req.user._id }, { $pull: { recentlyViewed: { product } } });
    await User.updateOne({ _id: req.user._id }, { $push: { recentlyViewed: { $each: [{ product, viewedAt: new Date() }], $position: 0, $slice: 20 } } });
    res.json({ success: true });
  },
  async listMyAddresses(req, res) {
    res.json({ success: true, data: await Address.find({ user: req.user._id }).sort({ isDefault: -1, createdAt: -1 }) });
  },
  async addMyAddress(req, res) {
    const count = await Address.countDocuments({ user: req.user._id });
    if (count >= 20) throw ApiError.conflict('You can save up to 20 addresses', 'ADDRESS_LIMIT');
    const address = await Address.create({ ...req.body, user: req.user._id, isDefault: req.body.isDefault || count === 0 });
    if (address.isDefault) await clearOtherDefaults(address);
    res.status(201).json({ success: true, data: address });
  },
  async updateMyAddress(req, res) {
    const address = await ownAddress(req);
    address.set(req.body);
    await address.save();
    if (address.isDefault) await clearOtherDefaults(address);
    res.json({ success: true, data: address });
  },
  async deleteMyAddress(req, res) {
    await (await ownAddress(req)).deleteOne();
    res.json({ success: true, message: 'Address removed' });
  },
  async listMyNotifications(req, res) {
    res.json(await paginate(Notification, { user: req.user._id }, req.q));
  },
  async markMyNotificationsRead(req, res) {
    await Notification.updateMany({ user: req.user._id, readAt: null }, { readAt: new Date() });
    res.json({ success: true });
  },
};
