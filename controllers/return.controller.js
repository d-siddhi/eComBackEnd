const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, sameId } = require('../utils/helpers');
const { can } = require('../config/rbac');
const { ReturnRequest } = require('../models');
const returns = require('../services/return.service');
const orders = require('../services/order.service');

const isReviewer = (user) => can(user, 'returns.view');

async function find(req) {
  const rr = await ReturnRequest.findById(req.params.id);
  if (!rr || (!isReviewer(req.user) && !sameId(rr.user, req.user))) throw ApiError.notFound('Return request');
  return rr;
}
async function done(req, res, action, rr, note) {
  await audit(req, `return.${action}`, 'ReturnRequest', rr._id, { reason: note, changes: { status: rr.status } });
  res.json({ success: true, data: rr });
}

module.exports = {
  async requestReturn(req, res) {
    const order = await orders.findVisible(req.body.orderId, req.user, false);
    res.status(201).json({ success: true, data: await returns.createReturn(order, req.user, req.body) });
  },
  async listReturns(req, res) {
    const { status, order } = req.q;
    res.json(await paginate(ReturnRequest, { ...(status && { status }), ...(order && { order }), ...(!isReviewer(req.user) && { user: req.user._id }) }, req.q,
      { populate: { path: 'order', select: 'orderNumber' } }));
  },
  async getReturn(req, res) {
    res.json({ success: true, data: await find(req) });
  },
  async sendReturnInformation(req, res) {
    const rr = await find(req);
    if (!sameId(rr.user, req.user)) throw ApiError.forbidden();
    if (rr.status !== 'info_requested') throw ApiError.conflict('No further information was requested', 'INVALID_STATUS');
    const { description, images = [] } = req.body;
    const updated = await returns.move(rr, 'under_review', { actor: req.user, note: description, set: { images: [...rr.images, ...images].slice(0, 20) } });
    res.json({ success: true, data: updated });
  },
  async decideReturn(req, res) {
    const { decision, note } = req.body;
    await done(req, res, 'decision', await returns.decide(await find(req), decision, note, req.user), note);
  },
  async markReturnReceived(req, res) {
    await done(req, res, 'received', await returns.move(await find(req), 'item_received', { actor: req.user, note: req.body.note }), req.body.note);
  },
  async inspectReturn(req, res) {
    await done(req, res, 'inspected', await returns.inspect(await find(req), req.body.items, req.body.note, req.user), req.body.note);
  },
  async completeReplacement(req, res) {
    await done(req, res, 'replacement', await returns.completeReplacement(await find(req), req.body, req.user), req.body.note);
  },
};
