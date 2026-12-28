const ApiError = require('../utils/ApiError');
const { round2, publicNumber } = require('../utils/helpers');
const { Order, Payment, Refund, ReturnRequest } = require('../models');
const providers = require('./paymentProvider');
const { notify } = require('./notification.service');

/** Creates a refund awaiting finance approval. The total can never exceed the captured amount. */
async function requestRefund({ paymentId, amount, reason, returnRequest, requestedBy }) {
  const value = round2(amount);
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, status: 'success', $expr: { $lte: [{ $add: ['$refundReserved', value] }, { $add: ['$amount', 0.001] }] } },
    { $inc: { refundReserved: value } },
    { returnDocument: 'after' },
  );
  if (!payment) throw ApiError.conflict('The payment was not captured, or this exceeds the refundable amount', 'REFUND_NOT_ALLOWED');
  try {
    return await Refund.create({
      refundNumber: publicNumber('RFD'), payment: payment._id, order: payment.order, returnRequest, amount: value,
      currency: payment.currency, reason, requestedBy,
    });
  } catch (err) {
    await Payment.updateOne({ _id: payment._id }, { $inc: { refundReserved: -value } });
    throw err;
  }
}

async function decideRefund(id, { decision, note, reference }, actor) {
  // A refund that stopped on a provider error may be approved again; the provider key stays the same.
  const claim = { _id: id, $or: [{ status: 'requested' }, { status: 'processing', lastError: { $ne: null } }] };
  const existing = await Refund.findById(id).populate('payment');
  if (!existing) throw ApiError.notFound('Refund');
  const stamp = { decidedBy: actor._id, decisionNote: note, decidedAt: new Date() };

  if (decision === 'reject') {
    const rejected = await Refund.findOneAndUpdate({ _id: id, status: 'requested' }, { status: 'rejected', ...stamp }, { returnDocument: 'after' });
    if (!rejected) throw ApiError.conflict(`Refund is already ${existing.status}`, 'INVALID_STATUS');
    await Payment.updateOne({ _id: rejected.payment }, { $inc: { refundReserved: -rejected.amount } });
    if (rejected.returnRequest) await finishReturn(rejected.returnRequest, 'closed', `Refund rejected: ${note || 'no reason given'}`, actor);
    return rejected;
  }

  const manual = existing.payment.method === 'cod';
  if (manual && !reference) throw ApiError.badRequest('Enter the bank or cash reference for a cash on delivery refund', 'REFERENCE_REQUIRED');
  const refund = await Refund.findOneAndUpdate(claim, { status: 'processing', lastError: null, ...stamp }, { returnDocument: 'after' });
  if (!refund) throw ApiError.conflict(`Refund is already ${existing.status}`, 'INVALID_STATUS');

  let result;
  try {
    result = manual ? { ok: true, reference } : await providers.byName(existing.payment.provider).refund({
      paymentReference: existing.payment.providerReference, amount: refund.amount, currency: refund.currency, idempotencyKey: String(refund._id),
    });
  } catch (err) {
    // The outcome is unknown, so the amount stays reserved until the refund is retried.
    await Refund.updateOne({ _id: id }, { lastError: err.message || 'Provider error' });
    throw new ApiError(502, 'PROVIDER_ERROR', 'The payment provider did not confirm the refund. It can be approved again.');
  }
  if (!result.ok) {
    await Payment.updateOne({ _id: refund.payment }, { $inc: { refundReserved: -refund.amount } });
    return Refund.findByIdAndUpdate(id, { status: 'failed', lastError: result.error }, { returnDocument: 'after' });
  }

  const done = await Refund.findByIdAndUpdate(id, { status: 'success', providerReference: result.reference, completedAt: new Date() }, { returnDocument: 'after' });
  const payment = await Payment.findByIdAndUpdate(refund.payment, { $inc: { refundedAmount: refund.amount } }, { returnDocument: 'after' });
  // A refund of a duplicate payment does not affect the payment that settled the order.
  const order = await Order.findOneAndUpdate(
    { _id: refund.order, payment: payment._id },
    { paymentStatus: round2(payment.refundedAmount) >= payment.amount ? 'refunded' : 'partially_refunded' },
    { returnDocument: 'after' },
  );
  if (refund.returnRequest) await finishReturn(refund.returnRequest, 'refund_completed', `Refund ${refund.refundNumber} completed`, actor);
  notify(payment.user, {
    type: 'refund', title: `Refund of ${refund.currency} ${refund.amount} completed`, message: `Refund reference: ${refund.refundNumber}`,
    resourceType: 'order', resourceId: order?._id ?? refund.order,
  });
  return done;
}

/** Closes a return, and marks the order returned once every unit has been refunded. */
async function finishReturn(id, status, note, actor) {
  const rr = await ReturnRequest.findOneAndUpdate({ _id: id, status: 'inspected' },
    { status, completedAt: new Date(), $push: { statusHistory: { status, note, changedBy: actor._id } } }, { returnDocument: 'after' });
  if (!rr || status !== 'refund_completed') return;
  const [order, returns] = await Promise.all([Order.findById(rr.order), ReturnRequest.find({ order: rr.order, status: 'refund_completed' })]);
  const returned = returns.flatMap((r) => r.items).reduce((s, i) => s + (i.acceptedQuantity || 0), 0);
  const bought = order.items.reduce((s, i) => s + i.quantity, 0);
  if (returned >= bought) {
    await Order.updateOne({ _id: order._id, status: 'delivered' },
      { status: 'returned', $push: { statusHistory: { status: 'returned', note: 'All items returned', changedBy: actor._id } } });
  }
}

module.exports = { requestRefund, decideRefund };
