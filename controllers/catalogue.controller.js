const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { slugify, round2, sameId } = require('../utils/helpers');
const { can } = require('../config/rbac');
const { Product, ProductVariant, Category, Brand, Banner, Inventory, Promotion, Seller } = require('../models');
const { ensureRow } = require('../services/inventory.service');
const { tellWaiting } = require('../services/stockAlert.service');
const catalogue = require('../services/catalogue.service');

const seesAll = (user) => can(user, 'products.view');
const owns = (user, product) => can(user, 'products.own') && sameId(product.seller, user);
/** A seller gets 404 for other people's products, so ids cannot be probed. */
async function findEditable(req) {
  const product = await Product.findById(req.params.id);
  if (!product || (!can(req.user, 'products.manage') && !owns(req.user, product))) throw ApiError.notFound('Product');
  return product;
}
/** Only the store decides what is featured on the home page. */
function assertAllowedFields(req) {
  if (req.body.isFeatured && !can(req.user, 'products.manage')) throw ApiError.forbidden('Only the store can feature products');
}
const clean = (body) => Object.fromEntries(Object.entries(body).map(([k, v]) => [k, v === null ? undefined : v]));

async function assertReferences({ category, brand }) {
  if (category && !(await Category.exists({ _id: category }))) throw ApiError.badRequest('Category does not exist', 'INVALID_CATEGORY');
  if (brand && !(await Brand.exists({ _id: brand }))) throw ApiError.badRequest('Brand does not exist', 'INVALID_BRAND');
}

module.exports = {
  async getHomePage(req, res) {
    const now = new Date();
    const live = { $and: [{ $or: [{ startsAt: null }, { startsAt: { $lte: now } }] }, { $or: [{ endsAt: null }, { endsAt: { $gt: now } }] }] };
    const top = async (extra) => (await catalogue.searchProducts({ page: 1, limit: 12, ...extra })).data;
    const [banners, categories, promotions, featured, newArrivals, bestSellers] = await Promise.all([
      Banner.find({ isActive: true, ...live }).sort({ position: 1, sortOrder: 1 }),
      Category.find({ status: 'active', parent: null }).sort({ sortOrder: 1, name: 1 }).select('name slug imageUrl'),
      Promotion.find({ isActive: true, startsAt: { $lte: now }, endsAt: { $gt: now } }).select('name description bannerUrl discountType discountValue endsAt'),
      top({ featured: true, sort: 'newest' }), top({ sort: 'newest' }), top({ sort: 'popularity' }),
    ]);
    res.json({ success: true, data: { banners, categories, promotions, featured, newArrivals, bestSellers: bestSellers.filter((p) => p.soldCount > 0) } });
  },

  async listCurrentPromotions(req, res) {
    const now = new Date();
    const data = await Promotion.find({ isActive: true, startsAt: { $lte: now }, endsAt: { $gt: now } })
      .select('name description bannerUrl discountType discountValue products categories startsAt endsAt');
    res.json({ success: true, data });
  },
  async listCategories(req, res) {
    const filter = seesAll(req.user) ? {} : { status: 'active' };
    const all = await Category.find(filter).sort({ sortOrder: 1, name: 1 }).lean();
    const children = (parent) => all.filter((c) => String(c.parent) === String(parent)).map((c) => ({ ...c, children: children(c._id) }));
    res.json({ success: true, data: children(null) });
  },
  async createCategory(req, res) {
    const ancestors = await catalogue.ancestorsOf(req.body.parent);
    const category = await Category.create({ ...req.body, slug: req.body.slug || slugify(req.body.name), ancestors });
    await audit(req, 'category.create', 'Category', category._id);
    res.status(201).json({ success: true, data: category });
  },
  async updateCategory(req, res) {
    const category = await Category.findById(req.params.id);
    if (!category) throw ApiError.notFound('Category');
    category.set(req.body);
    const moved = category.isModified('parent');
    if (moved) category.ancestors = await catalogue.ancestorsOf(category.parent, category._id);
    await category.save();
    if (moved) await catalogue.refreshDescendants(category);
    await audit(req, 'category.update', 'Category', category._id, { changes: req.body });
    res.json({ success: true, data: category });
  },

  async listProducts(req, res) {
    res.json(await catalogue.searchProducts(req.q, { staff: seesAll(req.user) }));
  },
  async getProduct(req, res) {
    const byId = /^[a-f\d]{24}$/i.test(req.params.idOrSlug);
    const query = Product.findOne({ ...(byId ? { _id: req.params.idOrSlug } : { slug: req.params.idOrSlug }) })
      .populate('category', 'name slug status ancestors').populate('brand', 'name slug logoUrl').select('+costPrice');
    const product = await query.lean();
    const staff = !!product && (seesAll(req.user) || owns(req.user, product));
    const hidden = product && !staff && (product.status !== 'active' || product.category.status !== 'active' || await Category.exists({ _id: { $in: product.category.ancestors }, status: 'inactive' }));
    if (!product || hidden) throw ApiError.notFound('Product');
    if (!staff) delete product.costPrice;
    const [variants, stock, [withStock], shop] = await Promise.all([
      ProductVariant.find({ product: product._id, ...(!staff && { status: 'active' }) }).lean(),
      Inventory.find({ product: product._id }).lean(),
      catalogue.withAvailability([product]),
      product.seller && Seller.findOne({ user: product.seller }).select('shopName').lean(),
    ]);
    const of = (v) => { const s = stock.find((x) => String(x.variant) === String(v._id)); return s ? s.onHand - s.reserved : 0; };
    res.json({
      success: true,
      data: {
        ...withStock,
        soldBy: shop?.shopName,
        discountPercent: product.compareAtPrice > product.price ? round2(100 - (product.price / product.compareAtPrice) * 100) : 0,
        variants: variants.map((v) => ({ ...v, price: v.price ?? product.price, availableQuantity: of(v), inStock: of(v) > 0 })),
      },
    });
  },
  async createProduct(req, res) {
    assertAllowedFields(req);
    await assertReferences(req.body);
    await catalogue.assertSkuFree(req.body.sku);
    const seller = can(req.user, 'products.manage') ? undefined : req.user._id;
    const slug = req.body.slug || `${slugify(req.body.name)}-${slugify(req.body.sku)}`;
    const product = await Product.create({ ...clean(req.body), slug, seller, createdBy: req.user._id, updatedBy: req.user._id });
    await ensureRow(product._id);
    await audit(req, 'product.create', 'Product', product._id);
    res.status(201).json({ success: true, data: product });
  },
  async updateProduct(req, res) {
    const product = await findEditable(req);
    assertAllowedFields(req);
    await assertReferences(req.body);
    if (req.body.sku) await catalogue.assertSkuFree(req.body.sku, product._id);
    product.set({ ...clean(req.body), updatedBy: req.user._id });
    await product.save();
    if (req.body.status === 'active') await tellWaiting(product._id);
    await audit(req, 'product.update', 'Product', product._id, { changes: req.body });
    res.json({ success: true, data: product });
  },
  async deactivateProduct(req, res) {
    // Never deleted, so old orders keep a valid reference.
    const product = await findEditable(req);
    product.set({ status: 'inactive', updatedBy: req.user._id });
    await product.save();
    await audit(req, 'product.deactivate', 'Product', product._id);
    res.json({ success: true, data: product });
  },
  async createVariant(req, res) {
    const product = await findEditable(req);
    await catalogue.assertSkuFree(req.body.sku);
    const variant = await ProductVariant.create({ ...clean(req.body), product: product._id });
    await ensureRow(product._id, variant._id);
    await Product.updateOne({ _id: product._id }, { hasVariants: true });
    await audit(req, 'variant.create', 'ProductVariant', variant._id);
    res.status(201).json({ success: true, data: variant });
  },
  async updateVariant(req, res) {
    await findEditable(req);
    const variant = await ProductVariant.findOne({ _id: req.params.variantId, product: req.params.id });
    if (!variant) throw ApiError.notFound('Variant');
    if (req.body.sku) await catalogue.assertSkuFree(req.body.sku, variant._id);
    variant.set(clean(req.body));
    await variant.save();
    if (req.body.status === 'active') await tellWaiting(variant.product);
    await audit(req, 'variant.update', 'ProductVariant', variant._id, { changes: req.body });
    res.json({ success: true, data: variant });
  },
};
