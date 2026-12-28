const { Types } = require('mongoose');
const audit = require('../services/audit.service');
const { dateRange, toCsv, round2 } = require('../utils/helpers');
const { Category, Inventory, Order, Payment, Refund, ReturnRequest, Seller, Setting, User, SupportTicket } = require('../models');

const id = (v) => new Types.ObjectId(v);
const PAID = ['paid', 'partially_refunded', 'refunded'];
const created = (q) => { const createdAt = dateRange(q.from, q.to); return createdAt ? { createdAt } : {}; };

/** Item-level filter for a product and/or a category with everything below it. */
async function itemFilter(q) {
  const f = {};
  if (q.product) f['items.product'] = id(q.product);
  if (q.category) f['items.category'] = { $in: await Category.distinct('_id', { $or: [{ _id: q.category }, { ancestors: q.category }] }) };
  return f;
}

/** JSON returns summary and rows; CSV exports the rows, and the export is audited. */
async function send(req, res, name, rows, summary) {
  if (req.q.format !== 'csv') return res.json({ success: true, data: { summary, rows } });
  await audit(req, 'report.export', 'Report', name, { changes: { from: req.q.from, to: req.q.to } });
  return res.type('text/csv').attachment(`${name}.csv`).send(`\ufeff${toCsv(rows)}`);
}

const groupByStatus = (Model, match) => Model.aggregate([
  { $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }, { $sort: { _id: 1 } },
  { $project: { _id: 0, status: '$_id', count: 1, amount: { $round: ['$amount', 2] } } },
]);

module.exports = {
  async getDashboardSummary(req, res) {
    const today = new Date(Date.now() - 86400000);
    const [ordersByStatus, last24h, lowStock, pendingReturns, pendingRefunds, openTickets, customers, pendingSellers] = await Promise.all([
      Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Order.aggregate([{ $match: { createdAt: { $gte: today }, status: { $ne: 'cancelled' } } }, { $group: { _id: null, orders: { $sum: 1 }, value: { $sum: '$totals.grandTotal' } } }]),
      Inventory.countDocuments({ $expr: { $lte: [{ $subtract: ['$onHand', '$reserved'] }, '$lowStockThreshold'] } }),
      ReturnRequest.countDocuments({ status: { $in: ['requested', 'under_review'] } }),
      Refund.countDocuments({ status: 'requested' }), SupportTicket.countDocuments({ status: { $nin: ['resolved', 'closed'] } }), User.countDocuments({ roles: { $in: ['user', 'buyer'] } }), Seller.countDocuments({ status: 'pending' }),
    ]);
    res.json({
      success: true,
      data: {
        ordersByStatus: Object.fromEntries(ordersByStatus.map((o) => [o._id, o.count])),
        last24Hours: { orders: last24h[0]?.orders || 0, value: round2(last24h[0]?.value || 0) }, lowStock, pendingReturns, pendingRefunds, openTickets, customers, pendingSellers,
      },
    });
  },
  /** Paid orders by order date. With a product/category filter, only matching items are counted. */
  async getSalesReport(req, res) {
    const { timezone, currency } = await Setting.current();
    const items = await itemFilter(req.q);
    const filtered = Object.keys(items).length > 0;
    const match = { ...created(req.q), paymentStatus: { $in: PAID }, ...(req.q.status && { status: req.q.status }), ...items };
    const day = { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } };
    const [byItem, byOrder, topProducts, refunds] = await Promise.all([
      Order.aggregate([{ $match: match }, { $unwind: '$items' }, { $match: items },
        { $group: { _id: day, orders: { $addToSet: '$_id' }, units: { $sum: '$items.quantity' }, itemRevenue: { $sum: '$items.lineTotal' }, discounts: { $sum: { $add: ['$items.promotionDiscount', '$items.couponDiscount'] } }, tax: { $sum: '$items.taxAmount' } } },
        { $sort: { _id: 1 } }]),
      filtered ? [] : Order.aggregate([{ $match: match }, { $group: { _id: day, shipping: { $sum: '$totals.shippingCharge' } } }]),
      Order.aggregate([{ $match: match }, { $unwind: '$items' }, { $match: items },
        { $group: { _id: '$items.product', name: { $last: '$items.name' }, units: { $sum: '$items.quantity' }, revenue: { $sum: '$items.lineTotal' } } },
        { $sort: { revenue: -1 } }, { $limit: 10 }, { $project: { _id: 0, product: '$_id', name: 1, units: 1, revenue: { $round: ['$revenue', 2] } } }]),
      filtered ? [] : Refund.aggregate([{ $match: { status: 'success', ...(req.q.from || req.q.to ? { completedAt: dateRange(req.q.from, req.q.to) } : {}) } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    ]);
    const rows = byItem.map((d) => {
      const shipping = byOrder.find((s) => s._id === d._id)?.shipping || 0;
      return { date: d._id, orders: d.orders.length, units: d.units, itemRevenue: round2(d.itemRevenue), shipping: round2(shipping), revenue: round2(d.itemRevenue + shipping), discounts: round2(d.discounts), tax: round2(d.tax) };
    });
    const total = (f) => round2(rows.reduce((s, r) => s + r[f], 0));
    const refunded = filtered ? undefined : round2(refunds[0]?.total || 0);
    await send(req, res, 'sales', rows, {
      currency, orders: total('orders'), units: total('units'), revenue: total('revenue'), discounts: total('discounts'), tax: total('tax'),
      refunded, netRevenue: filtered ? undefined : round2(total('revenue') - refunded), topProducts,
    });
  },
  async getOrderReport(req, res) {
    const match = { ...created(req.q), ...(req.q.status && { status: req.q.status }), ...(await itemFilter(req.q)) };
    const rows = await Order.aggregate([{ $match: match },
      { $group: { _id: { s: '$status', p: '$paymentStatus', m: '$paymentMethod' }, orders: { $sum: 1 }, value: { $sum: '$totals.grandTotal' } } }, { $sort: { '_id.s': 1 } },
      { $project: { _id: 0, status: '$_id.s', paymentStatus: '$_id.p', paymentMethod: '$_id.m', orders: 1, value: { $round: ['$value', 2] } } }]);
    await send(req, res, 'orders', rows, { orders: rows.reduce((s, r) => s + r.orders, 0), value: round2(rows.reduce((s, r) => s + r.value, 0)) });
  },
  async getPaymentReport(req, res) {
    const rows = await Payment.aggregate([{ $match: created(req.q) },
      { $group: { _id: { m: '$method', p: '$provider', s: '$status' }, count: { $sum: 1 }, amount: { $sum: '$amount' }, refunded: { $sum: '$refundedAmount' } } },
      { $sort: { '_id.m': 1 } }, { $project: { _id: 0, method: '$_id.m', provider: '$_id.p', status: '$_id.s', count: 1, amount: { $round: ['$amount', 2] }, refunded: { $round: ['$refunded', 2] } } }]);
    const paid = rows.filter((r) => r.status === 'success');
    await send(req, res, 'payments', rows, { collected: round2(paid.reduce((s, r) => s + r.amount, 0)), refunded: round2(paid.reduce((s, r) => s + r.refunded, 0)) });
  },
  async getReturnReport(req, res) {
    const [rows, reasons, refunds] = await Promise.all([
      ReturnRequest.aggregate([{ $match: created(req.q) }, { $group: { _id: { s: '$status', t: '$type' }, count: { $sum: 1 } } }, { $sort: { '_id.s': 1 } }, { $project: { _id: 0, status: '$_id.s', type: '$_id.t', count: 1 } }]),
      ReturnRequest.aggregate([{ $match: created(req.q) }, { $unwind: '$items' }, { $group: { _id: '$items.reason', units: { $sum: '$items.quantity' } } }, { $sort: { units: -1 } }, { $project: { _id: 0, reason: '$_id', units: 1 } }]),
      groupByStatus(Refund, created(req.q)),
    ]);
    await send(req, res, 'returns', rows, { reasons, refunds });
  },
  async getInventoryReport(req, res) {
    const filter = {
      ...(req.q.product && { product: id(req.q.product) }),
    };
    const productMatch = req.q.category
      ? { 'p.category': { $in: await Category.distinct('_id', { $or: [{ _id: req.q.category }, { ancestors: req.q.category }] }) } } : {};
    const found = await Inventory.aggregate([
      { $match: filter },
      { $lookup: { from: 'products', localField: 'product', foreignField: '_id', as: 'p' } }, { $unwind: '$p' },
      { $lookup: { from: 'productvariants', localField: 'variant', foreignField: '_id', as: 'v' } }, { $unwind: { path: '$v', preserveNullAndEmptyArrays: true } },
      // Skip the unused product-level row when stock is kept per variant.
      { $match: { $and: [productMatch, { $or: [{ 'p.hasVariants': false }, { variant: { $ne: null } }, { onHand: { $gt: 0 } }] }] } },
      { $sort: { 'p.name': 1 } },
    ]);
    const rows = found.map((r) => {
      const available = r.onHand - r.reserved;
      return {
        sku: r.v?.sku || r.p.sku, name: r.p.name, options: (r.v?.attributes || []).map((a) => `${a.name}: ${a.value}`).join(', '), onHand: r.onHand, reserved: r.reserved,
        available, lowStockThreshold: r.lowStockThreshold, lowStock: available <= r.lowStockThreshold, retailValue: round2(r.onHand * (r.v?.price ?? r.p.price)),
      };
    });
    await send(req, res, 'inventory', rows, {
      items: rows.length, unitsOnHand: rows.reduce((s, r) => s + r.onHand, 0), lowStock: rows.filter((r) => r.lowStock).length, retailValue: round2(rows.reduce((s, r) => s + r.retailValue, 0)),
    });
  },
};
