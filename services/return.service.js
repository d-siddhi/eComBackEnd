const ApiError = require('../utils/ApiError');
const { round2, publicNumber } = require('../utils/helpers');
const { RETURN_TRANSITIONS } = require('../config/constants');
const { Order, ReturnRequest } = require('../models');
const inventory = require('./inventory.service');
const { requestRefund } = require('./refund.service');
const { notify } = require('./notification.service');

const giveBack = (orderId, i) => Order.updateOne({ _id: orderId, 'items._id': i.orderItem }, { $inc: { 'items.$.returnableQuantity': i.quantity } });

async function createReturn(order, user, { type, items, description, images }) {
  if (order.status !== 'delivered') throw ApiError.conflict('Only delivered orders can be returned', 'NOT_RETURNABLE');
  if (new Set(items.map((i) => i.orderItem)).size !== items.length) throw ApiError.badRequest('Each order item can be listed only once', 'VALIDATION_ERROR');

  const lines = items.map((i) => {
    const line = order.items.id(i.orderItem);
    if (!line) throw ApiError.badRequest('Item is not part of this order', 'INVALID_ITEM');
    if (!line.isReturnable) throw ApiError.conflict(`${line.name} cannot be returned`, 'NOT_RETURNABLE');
    if (Date.now() > order.deliveredAt.getTime() + line.returnWindowDays * 86400000) {
      throw ApiError.conflict(`The ${line.returnWindowDays}-day return period for ${line.name} has ended`, 'RETURN_WINDOW_CLOSED');
    }
    return {
      orderItem: line._id, product: line.product, variant: line.variant, name: line.name, sku: line.sku, quantity: i.quantity, reason: i.reason,
      refundAmount: type === 'refund' ? round2((line.lineTotal * i.quantity) / line.quantity) : 0,
    };
  });

  const taken = [];
  try {
    for (const l of lines) {
      // Atomic, so the same unit cannot be claimed by two requests.
      const r = await Order.updateOne(
        { _id: order._id, items: { $elemMatch: { _id: l.orderItem, returnableQuantity: { $gte: l.quantity } } } },
        { $inc: { 'items.$.returnableQuantity': -l.quantity } });
      if (!r.modifiedCount) throw ApiError.conflict(`That quantity of ${l.name} is not available to return`, 'RETURN_QUANTITY');
      taken.push(l);
    }
    return await ReturnRequest.create({
      returnNumber: publicNumber('RET'), order: order._id, user: user._id, type, items: lines, description, images,
      statusHistory: [{ status: 'requested', changedBy: user._id }],
    });
  } catch (err) {
    for (const l of taken) await giveBack(order._id, l);
    throw err;
  }
}

async function move(rr, to, { actor, note, set = {} }) {
  if (!RETURN_TRANSITIONS[rr.status].includes(to)) throw ApiError.conflict(`A return cannot go from ${rr.status} to ${to}`, 'INVALID_STATUS');
  const updated = await ReturnRequest.findOneAndUpdate({ _id: rr._id, status: rr.status },
    { $set: { status: to, ...set }, $push: { statusHistory: { status: to, note, changedBy: actor._id } } }, { returnDocument: 'after' });
  if (!updated) throw ApiError.conflict('The return was changed by someone else. Please reload it.', 'STALE_RECORD');
  notify(updated.user, { type: 'return', title: `Return ${updated.returnNumber}: ${to.replace(/_/g, ' ')}`, message: note, resourceType: 'return', resourceId: updated._id });
  return updated;
}

async function decide(rr, status, note, actor) {
  const updated = await move(rr, status, { actor, note, set: { decisionNote: note, decidedBy: actor._id } });
  if (status === 'rejected') for (const i of updated.items) await giveBack(updated.order, i);
  return updated;
}

/** Stock and refund amounts are decided here, after the goods have been looked at. */
async function inspect(rr, results, note, actor) {
  const items = rr.items.map((i) => {
    const r = results.find((x) => x.itemId === String(i._id));
    if (!r) throw ApiError.badRequest(`Inspection result is missing for ${i.name}`, 'VALIDATION_ERROR');
    if (r.acceptedQuantity > i.quantity || r.restockQuantity > i.quantity) throw ApiError.badRequest(`Quantity is too high for ${i.name}`, 'VALIDATION_ERROR');
    return {
      ...i.toObject(), acceptedQuantity: r.acceptedQuantity, restockedQuantity: r.restockQuantity, condition: r.condition,
      refundAmount: round2((i.refundAmount * r.acceptedQuantity) / i.quantity),
    };
  });
  const accepted = items.reduce((s, i) => s + i.acceptedQuantity, 0);
  let updated = await move(rr, 'inspected', { actor, note, set: { items } });

  for (const i of items.filter((x) => x.restockedQuantity > 0)) {
    await inventory.recordMovement({
      product: i.product, variant: i.variant, type: 'return', quantity: i.restockedQuantity, reason: i.condition,
      referenceType: 'return', referenceId: String(rr._id), actor: actor._id,
    });
  }
  const amount = round2(items.reduce((s, i) => s + i.refundAmount, 0));
  if (accepted === 0) return move(updated, 'closed', { actor, note: 'No items were accepted at inspection', set: { completedAt: new Date() } });
  if (rr.type === 'refund' && amount > 0) {
    const order = await Order.findById(rr.order);
    const refund = await requestRefund({ paymentId: order.payment, amount, reason: `Return ${rr.returnNumber}`, returnRequest: rr._id, requestedBy: actor._id });
    updated = await ReturnRequest.findByIdAndUpdate(rr._id, { refund: refund._id }, { returnDocument: 'after' });
  }
  return updated;
}

async function completeReplacement(rr, { courier, trackingNumber, note }, actor) {
  if (rr.type !== 'replacement') throw ApiError.conflict('This is not a replacement request', 'INVALID_STATUS');
  if (rr.status !== 'inspected') throw ApiError.conflict('Goods must be inspected first', 'INVALID_STATUS');
  const items = rr.items.filter((i) => i.acceptedQuantity > 0)
    .map((i) => ({ product: i.product, variant: i.variant, name: i.name, sku: i.sku, quantity: i.acceptedQuantity }));
  const meta = { referenceType: 'return', referenceId: String(rr._id), actor: actor._id, reason: 'Replacement' };
  await inventory.reserveAll(items, meta);
  let updated;
  try {
    updated = await move(rr, 'replacement_completed', { actor, note, set: { replacementCourier: courier, replacementTrackingNumber: trackingNumber, completedAt: new Date() } });
  } catch (err) {
    await inventory.releaseAll(items, meta);
    throw err;
  }
  await inventory.consumeAll(items, meta);
  return updated;
}

module.exports = { createReturn, move, decide, inspect, completeReplacement };
