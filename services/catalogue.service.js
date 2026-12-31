const { Types } = require('mongoose');
const ApiError = require('../utils/ApiError');
const { escapeRegex, sameId } = require('../utils/helpers');
const { Product, ProductVariant, Category, Brand, Inventory, Seller } = require('../models');

/** SKUs are unique across products and variants together. */
async function assertSkuFree(sku, exceptId) {
  const filter = { sku: sku.toUpperCase(), _id: { $ne: exceptId } };
  const [p, v] = await Promise.all([Product.exists(filter), ProductVariant.exists(filter)]);
  if (p || v) throw ApiError.conflict(`SKU ${sku.toUpperCase()} is already in use`, 'DUPLICATE_SKU');
}

async function ancestorsOf(parentId, selfId) {
  if (!parentId) return [];
  const parent = await Category.findById(parentId);
  if (!parent) throw ApiError.badRequest('Parent category does not exist', 'INVALID_PARENT');
  const chain = [...parent.ancestors, parent._id];
  if (selfId && chain.some((id) => sameId(id, selfId))) throw ApiError.badRequest('A category cannot be placed under itself', 'INVALID_PARENT');
  return chain;
}

/** Recomputes ancestors for everything below a moved category. */
async function refreshDescendants(category) {
  const children = await Category.find({ parent: category._id });
  for (const child of children) {
    child.ancestors = [...category.ancestors, category._id];
    await child.save();
    await refreshDescendants(child);
  }
}

const oid = (id) => new Types.ObjectId(String(id));

async function idsWithAttribute(name, value) {
  return ProductVariant.distinct('product', { status: 'active', attributes: { $elemMatch: { name: exact(name), value: exact(value) } } });
}
const exact = (s) => new RegExp(`^${escapeRegex(s)}$`, 'i');

/** Matches products with sellable stock, looking at active variants only when a product has variants. */
async function inStockFilter() {
  const available = { $expr: { $gt: ['$onHand', '$reserved'] } };
  const inactive = await ProductVariant.distinct('_id', { status: 'inactive' });
  const [plain, withVariants] = await Promise.all([
    Inventory.distinct('product', { ...available, variant: null }),
    Inventory.distinct('product', { ...available, variant: { $nin: [null, ...inactive] } }),
  ]);
  return { $or: [{ hasVariants: false, _id: { $in: plain } }, { hasVariants: true, _id: { $in: withVariants } }] };
}

async function searchProducts(q, { staff = false, seller } = {}) {
  const and = [{ status: staff && q.status ? q.status : staff ? { $exists: true } : 'active' }];

  if (seller) and.push({ seller });
  if (q.seller) and.push({ seller: oid(q.seller) });

  if (!staff) {
    const hidden = await Category.distinct('_id', { status: 'inactive' });
    if (hidden.length) {
      const below = await Category.distinct('_id', { ancestors: { $in: hidden } });
      and.push({ category: { $nin: [...hidden, ...below] } });
    }
  }
  if (q.category) {
    const byId = Types.ObjectId.isValid(q.category);
    const root = await Category.findOne(byId ? { _id: q.category } : { slug: q.category });
    const ids = root ? await Category.distinct('_id', { $or: [{ _id: root._id }, { ancestors: root._id }] }) : [];
    and.push({ category: { $in: ids } });
  }
  if (q.brand) {
    const parts = q.brand.split(',');
    const brands = await Brand.distinct('_id', { $or: [{ slug: { $in: parts } }, { _id: { $in: parts.filter((p) => /^[a-f\d]{24}$/i.test(p)) } }] });
    and.push({ brand: { $in: brands } });
  }
  if (q.minPrice != null) and.push({ price: { $gte: q.minPrice } });
  if (q.maxPrice != null) and.push({ price: { $lte: q.maxPrice } });
  if (q.minRating) and.push({ ratingAverage: { $gte: q.minRating } });
  if (q.featured) and.push({ isFeatured: true });
  if (q.inStock) and.push(await inStockFilter());
  for (const pair of q.attributes ? q.attributes.split(',') : []) {
    const [name, ...rest] = pair.split(':');
    const value = rest.join(':');
    if (!name || !value) throw ApiError.badRequest('attributes must look like colour:Red,size:M', 'VALIDATION_ERROR');
    and.push({ $or: [{ attributes: { $elemMatch: { name: exact(name), value: exact(value) } } }, { _id: { $in: await idsWithAttribute(name, value) } }] });
  }

  // Each word must match somewhere: name, SKU, keyword, brand or category.
  const words = (q.q || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
  for (const word of words) {
    const re = new RegExp(escapeRegex(word), 'i');
    const [brands, categories, variants] = await Promise.all([
      Brand.distinct('_id', { name: re }), Category.distinct('_id', { name: re }), ProductVariant.distinct('product', { sku: re }),
    ]);
    and.push({ $or: [{ name: re }, { sku: re }, { keywords: re }, { brand: { $in: brands } }, { category: { $in: categories } }, { _id: { $in: variants } }] });
  }

  const filter = { $and: and };
  const sort = {
    price_asc: { price: 1 }, price_desc: { price: -1 }, newest: { createdAt: -1 },
    popularity: { soldCount: -1, ratingAverage: -1 }, rating: { ratingAverage: -1, ratingCount: -1 },
    relevance: { score: -1, soldCount: -1 },
  }[q.sort || (words.length ? 'relevance' : 'newest')];

  const phrase = escapeRegex((q.q || '').trim());
  const hit = (regex, points) => ({ $cond: [{ $regexMatch: { input: '$name', regex, options: 'i' } }, points, 0] });
  // A name may start with its brand, so "iphone 18" finds "Apple iPhone 18" before "Case for iPhone 18".
  const pipeline = [
    { $match: filter },
    ...(sort.score ? [{ $addFields: { score: phrase ? { $add: [hit(`^(\\S+ )?${phrase}`, 4), hit(`^(\\S+ )?${phrase}$`, 2), hit(phrase, 2), ...words.map((w) => hit(escapeRegex(w), 1))] } : 0 } }] : []),
    { $sort: { ...sort, _id: -1 } },
    { $skip: (q.page - 1) * q.limit },
    { $limit: q.limit },
    { $project: { costPrice: 0, description: 0, score: 0, __v: 0 } },
  ];
  const [rows, total] = await Promise.all([Product.aggregate(pipeline), Product.countDocuments(filter)]);
  await Product.populate(rows, [{ path: 'category', select: 'name slug' }, { path: 'brand', select: 'name slug' }]);
  if (staff) {
    const shops = await Seller.find({ user: { $in: rows.map((p) => p.seller).filter(Boolean) } }).select('user shopName').lean();
    for (const p of rows) if (p.seller) p.soldBy = shops.find((s) => sameId(s.user, p.seller))?.shopName;
  }
  return {
    success: true,
    data: await withAvailability(rows),
    pagination: { page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) },
    ...(total === 0 && { message: 'No products match your search. Try different words or clear the filters.' }),
  };
}

/** Adds availableQuantity/inStock to plain product objects. */
async function withAvailability(products) {
  const ids = products.map((p) => oid(p._id));
  const [stock, activeVariants] = await Promise.all([
    Inventory.find({ product: { $in: ids } }).lean(),
    ProductVariant.distinct('_id', { product: { $in: ids }, status: 'active' }),
  ]);
  const active = new Set(activeVariants.map(String));
  return products.map((p) => {
    const available = stock
      .filter((s) => sameId(s.product, p._id) && (p.hasVariants ? active.has(String(s.variant)) : !s.variant))
      .reduce((sum, s) => sum + s.onHand - s.reserved, 0);
    return { ...p, availableQuantity: available, inStock: available > 0 };
  });
}

module.exports = { assertSkuFree, ancestorsOf, refreshDescendants, searchProducts, withAvailability };
