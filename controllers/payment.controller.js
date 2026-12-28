const { randomUUID } = require('crypto');
const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, sameId, dateRange } = require('../utils/helpers');
const { can } = require('../config/rbac');
const { Payment, Refund, PaymentEvent, ReturnRequest } = require('../models');
const providers = require('../services/paymentProvider');
const payments = require('../services/payment.service');
const refunds = require('../services/refund.service');
const orders = require('../services/order.service');

const listFilter = ({ status, method, from, to }) => {
  const createdAt = dateRange(from, to);
  return { ...(status && { status }), ...(method && { method }), ...(createdAt && { createdAt }) };
};

module.exports = {
  async initiatePayment(req, res) {
    const order = await orders.findVisible(req.body.orderId, req.user, false);
    const { payment, clientData } = await payments.initiate(order);
    res.status(201).json({ success: true, data: { payment, clientData } });
  },
  /** Called by the payment provider. req.body is the raw Buffer so that the signature can be checked. */
  async receivePaymentWebhook(req, res) {
    const provider = providers.active();
    const event = provider.parseWebhook(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), req.headers);
    res.json({ success: true, ...(await payments.handleEvent(provider, event)) });
  },
  /** Development only: sends a signed event through the same path as a real webhook. */
  async simulatePayment(req, res) {
    const provider = providers.active();
    const payment = await Payment.findOne({ _id: req.params.id, user: req.user._id, provider: 'mock' });
    if (!payment) throw ApiError.notFound('Payment');
    const raw = Buffer.from(JSON.stringify({
      eventId: randomUUID(), type: `payment.${req.body.outcome}`, providerReference: payment.providerReference, amount: payment.amount, currency: payment.currency,
    }));
    const event = provider.parseWebhook(raw, { 'x-webhook-signature': provider.sign(raw) });
    await payments.handleEvent(provider, event);
    res.json({ success: true, data: await Payment.findById(payment._id) });
  },
  async listPayments(req, res) {
    const staff = can(req.user, 'payments.manage');
    res.json(await paginate(Payment, { ...listFilter(req.q), ...(!staff && { user: req.user._id }) }, req.q, { populate: { path: 'order', select: 'orderNumber status' } }));
  },
  async getPayment(req, res) {
    const staff = can(req.user, 'payments.manage');
    const payment = await Payment.findById(req.params.id).populate('order', 'orderNumber status');
    if (!payment || (!staff && !sameId(payment.user, req.user))) throw ApiError.notFound('Payment');
    const [refundList, events] = await Promise.all([
      Refund.find({ payment: payment._id }).select(staff ? '' : 'refundNumber amount currency status completedAt createdAt'),
      staff ? PaymentEvent.find({ payment: payment._id }).sort({ createdAt: 1 }) : undefined,
    ]);
    res.json({ success: true, data: { ...payment.toObject(), refunds: refundList, events } });
  },
  async createRefund(req, res) {
    const { returnRequest } = req.body;
    if (returnRequest) {
      const payment = await Payment.findById(req.body.paymentId);
      const rr = await ReturnRequest.findOne({ _id: returnRequest, status: 'inspected', order: payment?.order });
      if (!rr) throw ApiError.badRequest('Return does not belong to this payment or is not inspected', 'INVALID_RETURN');
    }
    const refund = await refunds.requestRefund({ ...req.body, requestedBy: req.user._id });
    await audit(req, 'refund.request', 'Refund', refund._id, { reason: refund.reason, changes: { amount: refund.amount } });
    res.status(201).json({ success: true, data: refund });
  },
  async listRefunds(req, res) {
    res.json(await paginate(Refund, listFilter(req.q), req.q, { populate: { path: 'order', select: 'orderNumber' } }));
  },
  async decideRefund(req, res) {
    const refund = await refunds.decideRefund(req.params.id, req.body, req.user);
    await audit(req, `refund.${req.body.decision}`, 'Refund', refund._id, { reason: req.body.note, changes: { amount: refund.amount, status: refund.status } });
    res.json({ success: true, data: refund });
  },
};
