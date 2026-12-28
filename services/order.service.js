const ApiError = require('../utils/ApiError');
const { publicNumber, sameId } = require('../utils/helpers');
const { ORDER_TRANSITIONS } = require('../config/constants');
const { Cart, Order, Coupon, CouponRedemption, Shipment } = require('../models');
const inventory = require('./inventory.service');
const pricing = require('./pricing.service');
const payments = require('./payment.service');
const providers = require('./paymentProvider');
const { requestRefund } = require('./refund.service');
const { notify } = require('./notification.service');

async function redeemCoupon(coupon, userId, orderId) {
  const limited = () => ApiError.conflict('This coupon has reached its usage limit', 'COUPON_LIMIT');
  const global = await Coupon.updateOne(
    { _id: coupon._id, isActive: true, ...(coupon.usageLimit && { usedCount: { $lt: coupon.usageLimit } }) }, { $inc: { usedCount: 1 } });
  if (!global.modifiedCount) throw limited();
  try {
    // At the limit the filter does not match, the upsert collides with the unique index, and the use is refused.
    const use = () => CouponRedemption.updateOne({ coupon: coupon._id, user: userId, count: { $lt: coupon.perUserLimit } },
      { $inc: { count: 1 }, $push: { orders: orderId } }, { upsert: true });
    await use().catch((err) => { if (err.code === 11000) return use(); throw err; });
  } catch (err) {
    await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: -1 } });
    throw err.code === 11000 ? limited() : err;
  }
}

async function releaseCoupon(couponId, userId, orderId) {
  const r = await CouponRedemption.updateOne({ coupon: couponId, user: userId, orders: orderId }, { $inc: { count: -1 }, $pull: { orders: orderId } });
  if (r.modifiedCount) await Coupon.updateOne({ _id: couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
}

/** Rejects anything that would stop the order from being fulfilled. */
function assertCheckoutAllowed(q, { user, paymentMethod }) {
  if (!q.lines.length) throw ApiError.badRequest('Your cart is empty', 'CART_EMPTY');
  const blocked = q.lines.filter((l) => l.issues.some((i) => i.blocking));
  if (blocked.length) {
    throw ApiError.conflict('Some items cannot be ordered. Please review your cart.', 'CART_INVALID',
      blocked.map((l) => ({ itemId: l.itemId, name: l.product?.name, issues: l.issues })));
  }
  if (!q.options.length) throw ApiError.badRequest('We do not deliver to this address', 'DELIVERY_UNAVAILABLE');
  if (!q.shipping) throw ApiError.badRequest('Please choose an available delivery method', 'SHIPPING_METHOD_INVALID');
  if (q.settings.requireVerifiedEmailToOrder && !user.isEmailVerified) throw ApiError.forbidden('Verify your email address before ordering', 'EMAIL_NOT_VERIFIED');
  if (paymentMethod === 'online' && !providers.enabled()) throw ApiError.badRequest('Online payment is not available', 'ONLINE_PAYMENT_DISABLED');
  if (paymentMethod === 'cod') {
    if (!q.settings.codEnabled || !q.shipping.codAvailable) throw ApiError.badRequest('Cash on delivery is not available for this order', 'COD_UNAVAILABLE');
    if (q.totals.grandTotal > q.settings.codMaxOrderValue) throw ApiError.badRequest(`Cash on delivery is limited to ${q.settings.codMaxOrderValue}`, 'COD_LIMIT');
  }
}

/**
 * Creates an order from the cart. Works on a standalone MongoDB server (no transactions):
 * each step is atomic, and completed steps are undone if a later one fails.
 */
async function placeOrder({ user, idempotencyKey, address, shippingMethodId, paymentMethod, expectedTotal, ...extra }) {
  const previous = () => Order.findOne({ user: user._id, idempotencyKey });
  const existing = await previous();
  if (existing) return { order: existing, replayed: true };

  const cart = await Cart.findOne({ user: user._id });
  if (!cart?.items.length) throw ApiError.badRequest('Your cart is empty', 'CART_EMPTY');
  const q = await pricing.quote({ user, items: cart.items, couponCode: cart.couponCode, address, shippingMethodId, strict: true });
  assertCheckoutAllowed(q, { user, paymentMethod });
  if (expectedTotal != null && expectedTotal !== q.totals.grandTotal) {
    throw ApiError.conflict('The order total has changed. Please review it again.', 'TOTAL_CHANGED', { grandTotal: q.totals.grandTotal });
  }

  const order = new Order({
    orderNumber: publicNumber('ORD'), user: user._id, idempotencyKey,
    customer: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email, phone: user.phone },
    items: q.lines.map((l) => ({
      product: l.product._id, variant: l.variant?._id ?? null, category: l.product.category._id, seller: l.product.seller, name: l.product.name,
      sku: l.variant?.sku ?? l.product.sku, attributes: l.variant?.attributes ?? [], imageUrl: l.variant?.imageUrl || pricing.primaryImage(l.product),
      unitPrice: l.unitPrice, quantity: l.quantity, promotionDiscount: l.promotionDiscount, couponDiscount: l.couponDiscount,
      taxRate: l.taxRate, taxAmount: l.taxAmount, lineTotal: l.lineTotal, isReturnable: l.product.isReturnable,
      returnWindowDays: l.product.returnWindowDays ?? q.settings.returnWindowDays, returnableQuantity: l.quantity,
    })),
    shippingAddress: address,
    shippingMethod: { id: q.shipping.id, name: q.shipping.name, minDays: q.shipping.minDays, maxDays: q.shipping.maxDays },
    estimatedDeliveryAt: new Date(Date.now() + q.shipping.maxDays * 86400000),
    currency: q.settings.currency, totals: q.totals, coupon: q.coupon ? { id: q.coupon._id, code: q.coupon.code } : undefined,
    paymentMethod, paymentStatus: q.totals.grandTotal === 0 ? 'paid' : 'pending',
    reservationExpiresAt: paymentMethod === 'online' && q.totals.grandTotal > 0 ? new Date(Date.now() + q.settings.reservationMinutes * 60000) : undefined,
    statusHistory: [{ status: 'placed', changedBy: user._id }],
    ...extra,
  });
  const meta = { referenceType: 'order', referenceId: String(order._id), actor: user._id };

  const undo = [];
  try {
    // Emptying the exact cart version that was priced lets only one of several parallel submissions continue.
    const claimed = await Cart.updateOne({ _id: cart._id, __v: cart.__v }, { $set: { items: [], lastCheckedOutAt: new Date() }, $unset: { couponCode: 1 }, $inc: { __v: 1 } });
    if (!claimed.modifiedCount) {
      const winner = await previous();
      if (winner) return { order: winner, replayed: true };
      throw ApiError.conflict('Your cart is being checked out or has changed. Please retry.', 'CART_CHANGED');
    }
    undo.push(() => Cart.updateOne({ _id: cart._id, items: { $size: 0 } }, { $set: { items: cart.items, couponCode: cart.couponCode }, $inc: { __v: 1 } }));
    await inventory.reserveAll(order.items, meta);
    undo.push(() => inventory.releaseAll(order.items, { ...meta, reason: 'Order was not created' }));
    if (q.coupon) {
      await redeemCoupon(q.coupon, user._id, order._id);
      undo.push(() => releaseCoupon(q.coupon._id, user._id, order._id));
    }
    if (paymentMethod === 'cod' && q.totals.grandTotal > 0) {
      const payment = await payments.createCodPayment(order);
      undo.push(() => payment.deleteOne());
    }
    await order.save();
  } catch (err) {
    for (const step of undo.reverse()) await step().catch((e) => console.error('Order rollback step failed:', e));
    throw err;
  }
  notify(user._id, { type: 'order', title: `Order ${order.orderNumber} placed`, message: `Total: ${order.currency} ${order.totals.grandTotal}`, resourceType: 'order', resourceId: order._id });
  for (const seller of new Set(order.items.filter((i) => i.seller).map((i) => String(i.seller)))) {
    notify(seller, { type: 'sale', title: `New order ${order.orderNumber}`, message: order.items.filter((i) => sameId(i.seller, seller)).map((i) => `${i.quantity} x ${i.name}`).join(', '), resourceType: 'sale', resourceId: order._id });
  }
  return { order, replayed: false };
}

/** Moves an order to its next status and performs the matching stock, coupon and payment work. */
async function changeStatus(order, to, { actor, note, guard = {}, notifyCustomer = true } = {}) {
  if (!ORDER_TRANSITIONS[order.status].includes(to)) throw ApiError.conflict(`An order cannot go from ${order.status} to ${to}`, 'INVALID_STATUS');
  if (to === 'confirmed' && order.paymentMethod === 'online' && order.paymentStatus !== 'paid') {
    throw ApiError.conflict('Online payment has not been received yet', 'PAYMENT_PENDING');
  }
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status, ...guard },
    {
      $set: {
        status: to,
        ...(to === 'cancelled' && { cancelReason: note, cancelledAt: new Date() }),
        ...(to === 'delivered' && { deliveredAt: new Date() }),
      },
      $push: { statusHistory: { status: to, note, changedBy: actor?._id } },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw ApiError.conflict('The order was changed by someone else. Please reload it.', 'STALE_RECORD');

  const meta = { referenceType: 'order', referenceId: String(order._id), actor: actor?._id, reason: note };
  if (to === 'shipped') await inventory.consumeAll(updated.items, meta);
  if (to === 'delivered') await payments.settleCod(updated);
  if (to === 'cancelled') {
    await inventory.releaseAll(updated.items, meta);
    if (updated.coupon?.id) await releaseCoupon(updated.coupon.id, updated.user, updated._id);
    await Shipment.updateOne({ order: order._id, status: 'created' }, { status: 'cancelled', $push: { events: { status: 'cancelled', note } } });
  }
  if (to === 'cancelled' || to === 'returned') {
    await payments.closeOpenPayments(order._id, `Order ${to}`);
    if (updated.paymentStatus === 'paid' && updated.payment) {
      await requestRefund({ paymentId: updated.payment, amount: updated.totals.grandTotal, reason: `Order ${to}: ${note || 'no reason given'}`, requestedBy: actor?._id });
    }
  }
  if (notifyCustomer) {
    notify(updated.user, { type: 'order', title: `Order ${updated.orderNumber} is ${to.replace(/_/g, ' ')}`, message: note, resourceType: 'order', resourceId: updated._id });
  }
  return updated;
}

/** Cancels online orders that were not paid in time, returning their stock to sale. */
async function expireUnpaidOrders() {
  const due = await Order.find({ status: 'placed', paymentStatus: { $in: ['pending', 'failed'] }, reservationExpiresAt: { $lt: new Date() } }).limit(200);
  for (const order of due) {
    await changeStatus(order, 'cancelled', { note: 'Payment was not completed in time', guard: { paymentStatus: { $in: ['pending', 'failed'] } } })
      .catch((err) => { if (err.code !== 'STALE_RECORD') console.error(`Could not expire order ${order.orderNumber}:`, err); });
  }
  return due.length;
}

/** Customers get 404 for other people's orders, so order ids cannot be probed. */
async function findVisible(id, user, staffAllowed) {
  const order = await Order.findById(id);
  if (!order || (!staffAllowed && !sameId(order.user, user))) throw ApiError.notFound('Order');
  return order;
}

module.exports = { assertCheckoutAllowed, placeOrder, changeStatus, expireUnpaidOrders, findVisible };
