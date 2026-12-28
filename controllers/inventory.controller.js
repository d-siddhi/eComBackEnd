const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, dateRange, sameId } = require('../utils/helpers');
const { can } = require('../config/rbac');
const { Inventory, Product, StockMovement } = require('../models');
const inventory = require('../services/inventory.service');

const populate = [{ path: 'product', select: 'name sku status' }, { path: 'variant', select: 'sku attributes' }];

/** The products a seller may see stock for, or undefined for staff, who see all. */
const ownProducts = (user) => (can(user, 'inventory.manage') ? undefined : Product.distinct('_id', { seller: user._id }));
/** Applies both limits, so asking for another seller's product finds nothing. */
async function productFilter(req) {
  const own = await ownProducts(req.user);
  const { product } = req.q;
  if (!own) return product ? { product } : {};
  return { product: { $in: product ? own.filter((id) => sameId(id, product)) : own } };
}
async function assertOwn(req, product) {
  const own = await ownProducts(req.user);
  if (own && !own.some((id) => sameId(id, product))) throw ApiError.notFound('Product');
}

module.exports = {
  async listInventory(req, res) {
    const filter = {
      ...(await productFilter(req)),
      ...(req.q.lowStock && { $expr: { $lte: [{ $subtract: ['$onHand', '$reserved'] }, '$lowStockThreshold'] } }),
    };
    res.json(await paginate(Inventory, filter, req.q, { sort: { updatedAt: -1 }, populate }));
  },
  async updateInventorySettings(req, res) {
    const found = await Inventory.findById(req.params.id);
    if (!found) throw ApiError.notFound('Inventory record');
    await assertOwn(req, found.product);
    const row = await Inventory.findByIdAndUpdate(found._id, req.body, { returnDocument: 'after' });
    await audit(req, 'inventory.update', 'Inventory', row._id, { changes: req.body });
    res.json({ success: true, data: row });
  },
  async listStockMovements(req, res) {
    const { type, from, to } = req.q;
    const createdAt = dateRange(from, to);
    res.json(await paginate(StockMovement, { ...(await productFilter(req)), ...(type && { type }), ...(createdAt && { createdAt }) }, req.q,
      // Orders are movements too, so a seller would otherwise learn the buyers' names.
      can(req.user, 'inventory.manage') ? { populate: [...populate, { path: 'actor', select: 'firstName lastName' }] } : { populate, select: '-actor' }));
  },
  async recordStockMovement(req, res) {
    await assertOwn(req, req.body.product);
    const result = await inventory.recordMovement({ ...req.body, ...(req.body.referenceId && { referenceType: 'manual' }), actor: req.user._id });
    await audit(req, 'stock.movement', 'Inventory', result.inventory._id, { reason: req.body.reason, changes: { type: req.body.type, quantity: req.body.quantity } });
    res.status(201).json({ success: true, data: result });
  },
};
