const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, publicNumber, escapeRegex } = require('../utils/helpers');
const { ORDER_TRANSITIONS, SHIPMENT_TRANSITIONS } = require('../config/constants');
const { ROLES } = require('../config/rbac');
const { Cart, Order, Shipment, User } = require('../models');
const orders = require('../services/order.service');
const pricing = require('../services/pricing.service');
const { notify } = require('../services/notification.service');

// Shipment statuses that also move the order.
const ORDER_STATUS = { dispatched: 'shipped', out_for_delivery: 'out_for_delivery', delivered: 'delivered', returned_to_sender: 'returned' };

const OPEN = Object.keys(SHIPMENT_TRANSITIONS).filter((s) => SHIPMENT_TRANSITIONS[s].length);

async function assertPartner(id) {
  if (id && !(await User.exists({ _id: id, roles: ROLES.DELIVERY, accountStatus: 'active' }))) throw ApiError.badRequest('Choose an active delivery partner', 'INVALID_PARTNER');
}
function tellPartner(shipment) {
  if (shipment.deliveryPartner) notify(shipment.deliveryPartner._id, { type: 'delivery', title: `Delivery ${shipment.shipmentNumber} is assigned to you`, resourceType: 'delivery', resourceId: shipment._id });
}
/** What a delivery partner needs at the door. The customer's address and phone disappear once it is finished. */
function deliveryView(s) {
  const o = s.order;
  const open = OPEN.includes(s.status);
  return {
    _id: s._id, shipmentNumber: s.shipmentNumber, orderNumber: o.orderNumber, status: s.status, packageCount: s.packageCount, deliveryAttempts: s.deliveryAttempts,
    exceptionReason: s.exceptionReason, estimatedDeliveryAt: s.estimatedDeliveryAt, deliveredAt: s.deliveredAt, city: o.shippingAddress.city, currency: o.currency,
    collect: open && o.paymentMethod === 'cod' && o.paymentStatus === 'pending' ? o.totals.grandTotal : 0,
    ...(open && { address: o.shippingAddress, items: o.items.map((i) => ({ name: i.name, quantity: i.quantity })) }),
  };
}

/** Moves a shipment, and the order with it. */
async function move(req, shipment) {
  const { status, location, note } = req.body;
  if (!SHIPMENT_TRANSITIONS[shipment.status].includes(status)) {
    throw ApiError.conflict(`A shipment cannot go from ${shipment.status} to ${status}`, 'INVALID_STATUS');
  }
  const order = await Order.findById(shipment.order);
  const orderStatus = ORDER_STATUS[status];
  // Skipped when a retry or second delivery attempt finds the order already there.
  if (orderStatus && order.status !== orderStatus) {
    if (!ORDER_TRANSITIONS[order.status].includes(orderStatus)) throw ApiError.conflict(`The order is ${order.status}`, 'INVALID_STATUS');
    await orders.changeStatus(order, orderStatus, { actor: req.user, note });
  }
  const now = new Date();
  const updated = await Shipment.findOneAndUpdate({ _id: shipment._id, status: shipment.status }, {
    $set: {
      status, ...(status === 'dispatched' && { dispatchedAt: now }), ...(status === 'delivered' && { deliveredAt: now }),
      ...(['failed_delivery', 'returned_to_sender'].includes(status) && { exceptionReason: note }),
    },
    ...(['failed_delivery', 'delivered'].includes(status) && { $inc: { deliveryAttempts: 1 } }),
    $push: { events: { status, location, note, by: req.user._id } },
  }, { returnDocument: 'after' });
  if (!updated) throw ApiError.conflict('The shipment was changed by someone else. Please reload it.', 'STALE_RECORD');
  await audit(req, 'shipment.status', 'Shipment', shipment._id, { reason: note, changes: { from: shipment.status, to: status } });
  return updated;
}

module.exports = {
  async getShippingOptions(req, res) {
    const cart = req.user && await Cart.findOne({ user: req.user._id });
    const q = await pricing.quote({ user: req.user || { customerGroup: 'regular' }, items: cart?.items || [], address: req.q });
    res.json({ success: true, data: { deliveryAvailable: q.options.length > 0, options: q.options } });
  },
  async listShipments(req, res) {
    const re = req.q.q && new RegExp(escapeRegex(req.q.q), 'i');
    const filter = { ...(req.q.status && { status: req.q.status }), ...(re && { $or: [{ trackingNumber: re }, { shipmentNumber: re }] }) };
    res.json(await paginate(Shipment, filter, req.q, { populate: [{ path: 'order', select: 'orderNumber status shippingAddress' }, { path: 'deliveryPartner', select: 'firstName lastName phone' }] }));
  },
  async createShipment(req, res) {
    const { orderId, ...fields } = req.body;
    const order = await Order.findById(orderId);
    if (!order) throw ApiError.notFound('Order');
    if (order.status !== 'packed') throw ApiError.conflict('The order must be packed first', 'INVALID_STATUS');
    await assertPartner(fields.deliveryPartner);
    const shipment = await Shipment.create({
      ...fields, order: order._id, shipmentNumber: publicNumber('SHP'), createdBy: req.user._id,
      estimatedDeliveryAt: fields.estimatedDeliveryAt || order.estimatedDeliveryAt, events: [{ status: 'created', by: req.user._id }],
    });
    await audit(req, 'shipment.create', 'Shipment', shipment._id);
    tellPartner(shipment);
    res.status(201).json({ success: true, data: shipment });
  },
  async updateShipment(req, res) {
    const shipment = await Shipment.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after' });
    if (!shipment) throw ApiError.notFound('Shipment');
    await audit(req, 'shipment.update', 'Shipment', shipment._id, { changes: req.body });
    res.json({ success: true, data: shipment });
  },
  async updateShipmentStatus(req, res) {
    const shipment = await Shipment.findById(req.params.id);
    if (!shipment) throw ApiError.notFound('Shipment');
    res.json({ success: true, data: await move(req, shipment) });
  },

  async listDeliveryPartners(req, res) {
    const data = await User.find({ roles: ROLES.DELIVERY, accountStatus: 'active' }).sort({ firstName: 1 }).select('firstName lastName phone');
    res.json({ success: true, data });
  },
  async assignShipment(req, res) {
    const { deliveryPartner } = req.body;
    await assertPartner(deliveryPartner);
    const shipment = await Shipment.findOneAndUpdate({ _id: req.params.id, status: { $in: OPEN } }, { deliveryPartner }, { returnDocument: 'after' }).populate('deliveryPartner', 'firstName lastName phone');
    if (!shipment) throw (await Shipment.exists({ _id: req.params.id })) ? ApiError.conflict('This shipment is already finished', 'INVALID_STATUS') : ApiError.notFound('Shipment');
    await audit(req, 'shipment.assign', 'Shipment', shipment._id, { changes: { deliveryPartner } });
    tellPartner(shipment);
    res.json({ success: true, data: shipment });
  },
  async listMyDeliveries(req, res) {
    const filter = { deliveryPartner: req.user._id, status: req.q.view === 'done' ? { $nin: OPEN } : { $in: OPEN } };
    const page = await paginate(Shipment, filter, req.q, { sort: req.q.view === 'done' ? { updatedAt: -1 } : { estimatedDeliveryAt: 1 }, populate: 'order' });
    res.json({ ...page, data: page.data.map(deliveryView) });
  },
  async updateMyDelivery(req, res) {
    const shipment = await Shipment.findOne({ _id: req.params.id, deliveryPartner: req.user._id });
    if (!shipment) throw ApiError.notFound('Delivery');
    const updated = await move(req, shipment);
    res.json({ success: true, data: deliveryView(await updated.populate('order')) });
  },
};
