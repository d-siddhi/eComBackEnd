const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, escapeRegex, dateRange, round2, sameId } = require('../utils/helpers');
const { can } = require('../config/rbac');
const { Address, Cart, Order, Seller, Setting, Shipment } = require('../models');
const orders = require('../services/order.service');
const pricing = require('../services/pricing.service');
const providers = require('../services/paymentProvider');

const ADDRESS_FIELDS = ['recipientName', 'phone', 'alternatePhone', 'line1', 'line2', 'landmark', 'city', 'state', 'postalCode', 'country', 'deliveryInstructions'];
const canReadAll = (user) => can(user, 'orders.view');

async function resolveAddress(req) {
  const source = req.body.addressId ? await Address.findOne({ _id: req.body.addressId, user: req.user._id }) : req.body.address;
  if (!source) throw ApiError.notFound('Address');
  return Object.fromEntries(ADDRESS_FIELDS.map((f) => [f, source[f]]));
}

module.exports = {
  async validateCheckout(req, res) {
    const cart = await Cart.findOne({ user: req.user._id });
    const address = await resolveAddress(req);
    const q = await pricing.quote({ user: req.user, items: cart?.items || [], couponCode: cart?.couponCode, address, shippingMethodId: req.body.shippingMethodId });
    const view = pricing.present(q);
    res.json({
      success: true,
      data: {
        ...view, shippingAddress: address, deliveryAvailable: q.options.length > 0, canCheckout: view.canCheckout && !!q.shipping,
        codAvailable: !!q.shipping?.codAvailable && q.settings.codEnabled && q.totals.grandTotal <= q.settings.codMaxOrderValue,
        onlineAvailable: providers.enabled(),
      },
    });
  },
  async placeOrder(req, res) {
    const key = req.get('idempotency-key');
    if (!key || !/^[\w-]{8,100}$/.test(key)) {
      throw ApiError.badRequest('Send an Idempotency-Key header (for example a UUID) that stays the same when this order is retried', 'IDEMPOTENCY_KEY_REQUIRED');
    }
    const { addressId, address: _address, ...body } = req.body;
    const { order, replayed } = await orders.placeOrder({ ...body, user: req.user, idempotencyKey: key, address: await resolveAddress(req) });
    const data = order.toObject();
    delete data.idempotencyKey;
    res.status(replayed ? 200 : 201).json({ success: true, replayed, data });
  },
  async listOrders(req, res) {
    const { status, paymentStatus, q, from, to } = req.q;
    const createdAt = dateRange(from, to);
    const re = q && new RegExp(escapeRegex(q), 'i');
    const filter = {
      ...(!canReadAll(req.user) && { user: req.user._id }), ...(status && { status }), ...(paymentStatus && { paymentStatus }),
      ...(createdAt && { createdAt }), ...(re && { $or: [{ orderNumber: re }, { 'customer.email': re }, { 'customer.name': re }] }),
    };
    res.json(await paginate(Order, filter, req.q, { select: '-statusHistory' }));
  },
  async getOrder(req, res) {
    const staff = canReadAll(req.user);
    const order = await orders.findVisible(req.params.id, req.user, staff);
    const query = Shipment.findOne({ order: order._id }).select(staff ? '' : 'courier trackingNumber trackingUrl status events.status events.location events.at estimatedDeliveryAt deliveredAt');
    if (staff) query.populate('deliveryPartner', 'firstName lastName phone');
    const shipment = await query;
    res.json({ success: true, data: { ...order.toObject(), shipment } });
  },
  /** Built from what was saved when the order was placed, so later price changes cannot alter it. */
  async getInvoice(req, res) {
    const order = await orders.findVisible(req.params.id, req.user, canReadAll(req.user));
    if (order.status === 'cancelled' || !['paid', 'partially_refunded', 'refunded'].includes(order.paymentStatus)) {
      throw ApiError.conflict('The invoice is ready once the order is paid', 'INVOICE_NOT_READY');
    }
    const [settings, shops] = await Promise.all([
      Setting.current(), Seller.find({ user: { $in: order.items.map((i) => i.seller).filter(Boolean) } }).select('user shopName'),
    ]);
    const { orderNumber, createdAt, customer, shippingAddress, currency, totals, coupon, paymentMethod, paymentStatus } = order.toObject();
    res.json({
      success: true,
      data: {
        store: { name: settings.storeName, email: settings.supportEmail, phone: settings.supportPhone, taxNumber: settings.taxRegistrationNumber },
        orderNumber, createdAt, customer, shippingAddress, currency, totals, couponCode: coupon?.code, paymentMethod, paymentStatus,
        items: order.items.map((i) => ({
          name: i.name, sku: i.sku, attributes: i.attributes, quantity: i.quantity, unitPrice: i.unitPrice, discount: round2(i.promotionDiscount + i.couponDiscount),
          taxRate: i.taxRate, taxAmount: i.taxAmount, lineTotal: i.lineTotal, soldBy: i.seller && shops.find((s) => sameId(s.user, i.seller))?.shopName,
        })),
      },
    });
  },
  async updateOrderStatus(req, res) {
    const order = await orders.findVisible(req.params.id, req.user, true);
    const { status, note } = req.body;
    const updated = await orders.changeStatus(order, status, { actor: req.user, note });
    await audit(req, 'order.status', 'Order', order._id, { reason: note, changes: { from: order.status, to: status } });
    res.json({ success: true, data: updated });
  },
  async cancelMyOrder(req, res) {
    const order = await orders.findVisible(req.params.id, req.user, false);
    const { customerCancellableStatuses } = await Setting.current();
    if (!customerCancellableStatuses.includes(order.status)) throw ApiError.conflict('This order can no longer be cancelled', 'NOT_CANCELLABLE');
    const updated = await orders.changeStatus(order, 'cancelled', { actor: req.user, note: req.body.reason });
    await audit(req, 'order.cancel', 'Order', order._id, { reason: req.body.reason });
    res.json({ success: true, data: updated });
  },
};
