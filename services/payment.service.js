const ApiError = require('../utils/ApiError');
const { publicNumber, sameId } = require('../utils/helpers');
const { Order, Payment, PaymentEvent } = require('../models');
const providers = require('./paymentProvider');
const { requestRefund } = require('./refund.service');
const { notify } = require('./notification.service');

const createCodPayment = (order) => Payment.create({
  order: order._id, user: order.user, method: 'cod', provider: 'cod', providerReference: publicNumber('COD'),
  amount: order.totals.grandTotal, currency: order.currency, status: 'pending',
});

/** Starts (or resumes) the single open online payment for an order. */
async function initiate(order) {
  if (order.paymentMethod !== 'online') throw ApiError.badRequest('This order is not paid online', 'NOT_ONLINE');
  if (order.status !== 'placed' || !['pending', 'failed'].includes(order.paymentStatus)) {
    throw ApiError.conflict('This order cannot be paid', 'NOT_PAYABLE');
  }
  const open = () => Payment.findOne({ order: order._id, isOpen: true });
  const existing = await open();
  if (existing) return { payment: existing, clientData: {} };
  const provider = providers.active();
  const intent = await provider.createIntent({ orderNumber: order.orderNumber, amount: order.totals.grandTotal, currency: order.currency });
  try {
    const payment = await Payment.create({
      order: order._id, user: order.user, method: 'online', provider: provider.name, providerReference: intent.reference,
      amount: order.totals.grandTotal, currency: order.currency,
    });
    return { payment, clientData: intent.clientData };
  } catch (err) {
    if (err.code === 11000) return { payment: await open(), clientData: {} };
    throw err;
  }
}

/** Safe to call any number of times for the same payment. */
async function settleSuccess(payment) {
  await Payment.updateOne({ _id: payment._id, status: { $ne: 'success' } },
    { $set: { status: 'success', paidAt: new Date(), isOpen: false }, $unset: { failureReason: 1 } });
  const order = await Order.findOneAndUpdate(
    { _id: payment.order, status: { $ne: 'cancelled' }, paymentStatus: { $in: ['pending', 'failed'] } },
    { $set: { paymentStatus: 'paid', payment: payment._id }, $unset: { reservationExpiresAt: 1 } },
    { returnDocument: 'after' },
  );
  if (order) {
    notify(order.user, { type: 'payment', title: `Payment received for order ${order.orderNumber}`, resourceType: 'order', resourceId: order._id });
    return;
  }
  // Money arrived for a cancelled or already-paid order, so give it back.
  const current = await Order.findById(payment.order);
  if (sameId(current.payment, payment)) return;
  try {
    await requestRefund({ paymentId: payment._id, amount: payment.amount, reason: 'Payment received for a cancelled or already paid order' });
  } catch (err) {
    if (err.code !== 'REFUND_NOT_ALLOWED') throw err; // Already requested by an earlier delivery of this event.
  }
}

async function handleEvent(provider, event) {
  const id = { provider: provider.name, eventId: event.eventId };
  let record;
  try {
    record = await PaymentEvent.create({ ...id, type: event.type, providerReference: event.reference, amount: event.amount, currency: event.currency });
  } catch (err) {
    if (err.code !== 11000) throw err;
    record = await PaymentEvent.findOne(id);
    if (record.processedAt) return { duplicate: true };
  }
  const finish = (extra) => PaymentEvent.updateOne({ _id: record._id }, { processedAt: new Date(), ...extra });

  const payment = await Payment.findOne({ provider: provider.name, providerReference: event.reference });
  if (!payment) { await finish({ error: 'Unknown payment reference' }); return { ignored: true }; }

  if (event.type === 'payment.success') {
    if (event.amount !== payment.amount || event.currency !== payment.currency) {
      console.error(`Payment ${payment._id}: amount or currency mismatch in event ${event.eventId}`);
      await finish({ payment: payment._id, error: 'Amount or currency mismatch' });
      return { ignored: true };
    }
    await settleSuccess(payment);
  } else if (event.type === 'payment.failed') {
    const failed = await Payment.findOneAndUpdate({ _id: payment._id, status: { $in: ['initiated', 'pending'] } },
      { status: 'failed', isOpen: false, failureReason: event.failureReason });
    if (failed) await Order.updateOne({ _id: payment.order, paymentStatus: 'pending' }, { paymentStatus: 'failed' });
  } else {
    await Payment.updateOne({ _id: payment._id, status: 'initiated' }, { status: 'pending' });
  }
  await finish({ payment: payment._id });
  return { processed: true };
}

/** Called when the courier has delivered, and therefore collected cash. */
async function settleCod(order) {
  const payment = await Payment.findOneAndUpdate({ order: order._id, method: 'cod', status: 'pending' },
    { status: 'success', paidAt: new Date(), isOpen: false }, { returnDocument: 'after' });
  if (payment) await Order.updateOne({ _id: order._id }, { paymentStatus: 'paid', payment: payment._id });
}

const closeOpenPayments = (orderId, reason) => Payment.updateMany({ order: orderId, isOpen: true }, { status: 'failed', isOpen: false, failureReason: reason });

module.exports = { createCodPayment, initiate, handleEvent, settleCod, closeOpenPayments };
