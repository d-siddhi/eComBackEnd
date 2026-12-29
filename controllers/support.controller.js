const { Types } = require('mongoose');
const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, publicNumber, round2, sameId } = require('../utils/helpers');
const { TICKET_TRANSITIONS } = require('../config/constants');
const { can } = require('../config/rbac');
const { Order, Product, ProductReview, Setting, SupportTicket, User } = require('../models');
const orders = require('../services/order.service');
const { notify } = require('../services/notification.service');

const isAgent = (user) => can(user, 'support.manage');

/** Customers never see internal staff notes. */
function ticketView(ticket, agent) {
  const t = ticket.toObject();
  if (!agent) t.messages = t.messages.filter((m) => !m.isInternal);
  return t;
}
async function findTicket(req) {
  const ticket = await SupportTicket.findById(req.params.id);
  if (!ticket || (!isAgent(req.user) && !sameId(ticket.user, req.user))) throw ApiError.notFound('Ticket');
  return ticket;
}
function setTicketStatus(ticket, status) {
  if (status === ticket.status) return;
  if (!TICKET_TRANSITIONS[ticket.status].includes(status)) throw ApiError.conflict(`A ticket cannot go from ${ticket.status} to ${status}`, 'INVALID_STATUS');
  ticket.status = status;
  if (status === 'resolved') ticket.resolvedAt = new Date();
  if (status === 'closed') ticket.closedAt = new Date();
}

async function refreshRating(productId) {
  const [r] = await ProductReview.aggregate([
    { $match: { product: new Types.ObjectId(String(productId)), status: 'approved' } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await Product.updateOne({ _id: productId }, { ratingAverage: r ? round2(r.avg) : 0, ratingCount: r?.count || 0 });
}

module.exports = {
  async createTicket(req, res) {
    const { message, attachments, order, ...fields } = req.body;
    if (order) await orders.findVisible(order, req.user, false);
    const ticket = await SupportTicket.create({
      ...fields, order, user: req.user._id, ticketNumber: publicNumber('TKT'),
      messages: [{ sender: req.user._id, senderType: 'customer', body: message, attachments }],
    });
    res.status(201).json({ success: true, data: ticketView(ticket, false) });
  },
  async listTickets(req, res) {
    const { status, assignedTo, priority } = req.q;
    const agent = isAgent(req.user);
    const filter = { ...(status && { status }), ...(priority && { priority }), ...(agent ? assignedTo && { assignedTo } : { user: req.user._id }) };
    res.json(await paginate(SupportTicket, filter, req.q, {
      sort: { updatedAt: -1 }, select: '-messages', populate: agent ? [{ path: 'user', select: 'firstName lastName email' }, { path: 'assignedTo', select: 'firstName lastName' }] : [],
    }));
  },
  async getTicket(req, res) {
    res.json({ success: true, data: ticketView(await findTicket(req), isAgent(req.user)) });
  },
  async replyToTicket(req, res) {
    const ticket = await findTicket(req);
    if (ticket.status === 'closed') throw ApiError.conflict('This ticket is closed', 'TICKET_CLOSED');
    const agent = isAgent(req.user) && !sameId(ticket.user, req.user);
    const isInternal = agent && !!req.body.isInternal;
    ticket.messages.push({ sender: req.user._id, senderType: agent ? 'staff' : 'customer', body: req.body.message, attachments: req.body.attachments, isInternal });
    // A customer reply reopens a ticket that was waiting for the customer.
    if (!agent && ['pending', 'resolved'].includes(ticket.status)) ticket.status = 'in_progress';
    await ticket.save();
    if (agent && !isInternal) notify(ticket.user, { type: 'support', title: `New reply on ticket ${ticket.ticketNumber}`, resourceType: 'ticket', resourceId: ticket._id });
    res.status(201).json({ success: true, data: ticketView(ticket, agent) });
  },
  async updateTicket(req, res) {
    const ticket = await findTicket(req);
    const { status, assignedTo, priority } = req.body;
    if (assignedTo) {
      const agent = await User.findOne({ _id: assignedTo, accountStatus: 'active' });
      if (!isAgent(agent)) throw ApiError.badRequest('Tickets can only be assigned to support staff', 'INVALID_ASSIGNEE');
      ticket.assignedTo = assignedTo;
      if (ticket.status === 'open' && !status) ticket.status = 'assigned';
    }
    if (priority) ticket.priority = priority;
    if (status) setTicketStatus(ticket, status);
    await ticket.save();
    await audit(req, 'ticket.update', 'SupportTicket', ticket._id, { changes: req.body });
    res.json({ success: true, data: ticketView(ticket, true) });
  },

  async listProductReviews(req, res) {
    const sort = { newest: { createdAt: -1 }, highest: { rating: -1 }, lowest: { rating: 1 } }[req.q.sort];
    const [page, counts] = await Promise.all([
      paginate(ProductReview, { product: req.params.id, status: 'approved' }, req.q, { sort, select: 'reviewerName rating title comment images createdAt' }),
      ProductReview.aggregate([{ $match: { product: new Types.ObjectId(req.params.id), status: 'approved' } }, { $group: { _id: '$rating', count: { $sum: 1 } } }]),
    ]);
    const stars = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, counts.find((c) => c._id === n)?.count || 0]));
    const count = counts.reduce((sum, c) => sum + c.count, 0);
    const average = count ? round2(counts.reduce((sum, c) => sum + c._id * c.count, 0) / count) : 0;
    res.json({ ...page, summary: { average, count, stars } });
  },
  async submitReview(req, res) {
    const order = await Order.findOne({ user: req.user._id, status: { $in: ['delivered', 'returned'] }, 'items.product': req.params.id, deliveredAt: { $ne: null } });
    if (!order) throw ApiError.forbidden('Only customers who received this product can review it', 'REVIEW_NOT_ALLOWED');
    const { autoApproveReviews } = await Setting.current();
    const review = await ProductReview.create({
      ...req.body, product: req.params.id, user: req.user._id, order: order._id,
      reviewerName: `${req.user.firstName} ${req.user.lastName ? `${req.user.lastName[0]}.` : ''}`.trim(), status: autoApproveReviews ? 'approved' : 'pending',
    });
    if (autoApproveReviews) await refreshRating(req.params.id);
    const { reportedBy, ...data } = review.toObject();
    res.status(201).json({ success: true, data });
  },
  async reportReview(req, res) {
    const r = await ProductReview.updateOne({ _id: req.params.id, status: 'approved', reportedBy: { $ne: req.user._id } }, { $addToSet: { reportedBy: req.user._id }, $inc: { reportCount: 1 } });
    if (!r.modifiedCount && !(await ProductReview.exists({ _id: req.params.id, status: 'approved' }))) throw ApiError.notFound('Review');
    res.json({ success: true, message: 'Thank you. Our team will check this review.' });
  },
  async listReviewsForModeration(req, res) {
    const { status, reported } = req.q;
    res.json(await paginate(ProductReview, { ...(status && { status }), ...(reported && { reportCount: { $gt: 0 } }) }, req.q, { populate: { path: 'product', select: 'name sku' } }));
  },
  async moderateReview(req, res) {
    const { status, note } = req.body;
    const review = await ProductReview.findByIdAndUpdate(req.params.id,
      { status, moderationNote: note, moderatedBy: req.user._id, ...(status === 'approved' && { reportedBy: [], reportCount: 0 }) }, { returnDocument: 'after' });
    if (!review) throw ApiError.notFound('Review');
    await refreshRating(review.product);
    await audit(req, 'review.moderate', 'ProductReview', review._id, { reason: note, changes: { status } });
    res.json({ success: true, data: review });
  },
};
