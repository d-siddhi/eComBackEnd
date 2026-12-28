const ApiError = require('../utils/ApiError');
const { round2, allocate, sameId } = require('../utils/helpers');
const { Category, Product, ProductVariant, Inventory, Promotion, Coupon, CouponRedemption, DeliveryZone, ShippingMethod, Setting } = require('../models');

/** Joins cart items with current catalogue and stock data and lists anything that blocks checkout. */
async function loadLines(items, settings) {
  const [products, variants, stock] = await Promise.all([
    Product.find({ _id: { $in: items.map((i) => i.product) } }).populate('category'),
    ProductVariant.find({ _id: { $in: items.map((i) => i.variant).filter(Boolean) } }),
    Inventory.find({ product: { $in: items.map((i) => i.product) } }),
  ]);
  const inactiveCategories = new Set();
  const ancestorIds = products.flatMap((p) => p.category?.ancestors || []);
  for (const c of await Category.find({ _id: { $in: ancestorIds }, status: 'inactive' }).select('_id')) inactiveCategories.add(String(c._id));

  return items.map((i) => {
    const product = products.find((p) => sameId(p, i.product));
    const variant = i.variant ? variants.find((v) => sameId(v, i.variant) && sameId(v.product, i.product)) : null;
    const row = stock.find((s) => sameId(s.product, i.product) && sameId(s.variant, i.variant));
    const available = row ? row.onHand - row.reserved : 0;
    const unitPrice = variant?.price ?? product?.price ?? 0;
    const issues = [];
    const add = (code, message, blocking = true) => issues.push({ code, message, blocking });

    const categoryOk = product?.category?.status === 'active' && !product.category.ancestors.some((a) => inactiveCategories.has(String(a)));
    if (!product || product.status !== 'active' || !categoryOk) add('PRODUCT_UNAVAILABLE', 'This product is no longer available');
    else if (product.hasVariants && !i.variant) add('VARIANT_REQUIRED', 'Please choose an option for this product');
    else if (i.variant && variant?.status !== 'active') add('VARIANT_UNAVAILABLE', 'The selected option is no longer available');
    else if (available < i.quantity) add('INSUFFICIENT_STOCK', available > 0 ? `Only ${available} left in stock` : 'Out of stock');
    if (i.quantity > settings.maxQuantityPerItem) add('QUANTITY_LIMIT', `Maximum ${settings.maxQuantityPerItem} per item`);
    if (product && i.priceWhenAdded != null && i.priceWhenAdded !== unitPrice) add('PRICE_CHANGED', `Price changed from ${i.priceWhenAdded} to ${unitPrice}`, false);

    return {
      itemId: i._id, product, variant, quantity: i.quantity, unitPrice, available, issues,
      subtotal: round2(unitPrice * i.quantity), promotionDiscount: 0, couponDiscount: 0,
    };
  });
}

function matches(rule, line, user) {
  if (rule.customerGroups.length && !rule.customerGroups.includes(user.customerGroup)) return false;
  if (!rule.products.length && !rule.categories.length) return true;
  const categoryIds = [line.product.category._id, ...line.product.category.ancestors];
  return rule.products.some((p) => sameId(p, line.product)) || rule.categories.some((c) => categoryIds.some((id) => sameId(id, c)));
}

/** Applies the single best automatic promotion to each line. A fixed promotion is per unit. */
async function applyPromotions(lines, user) {
  const now = new Date();
  const promotions = await Promotion.find({ isActive: true, startsAt: { $lte: now }, endsAt: { $gt: now } });
  for (const line of lines) {
    for (const p of promotions) {
      if (!matches(p, line, user)) continue;
      const value = p.discountType === 'percentage' ? (line.subtotal * p.discountValue) / 100 : p.discountValue * line.quantity;
      const discount = Math.min(line.subtotal, round2(value));
      if (discount > line.promotionDiscount) Object.assign(line, { promotionDiscount: discount, promotionName: p.name });
    }
  }
}

async function applyCoupon(code, lines, user) {
  const fail = (msg) => { throw ApiError.badRequest(msg, 'COUPON_INVALID'); };
  const coupon = await Coupon.findOne({ code: code.trim().toUpperCase() });
  const now = new Date();
  if (!coupon || !coupon.isActive || coupon.startsAt > now) fail('This coupon code is not valid');
  if (coupon.endsAt <= now) fail('This coupon has expired');
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) fail('This coupon has reached its usage limit');
  const used = await CouponRedemption.findOne({ coupon: coupon._id, user: user._id });
  if (used && used.count >= coupon.perUserLimit) fail('You have already used this coupon');

  const eligible = lines.filter((l) => matches(coupon, l, user) && (coupon.combinableWithPromotions || !l.promotionDiscount));
  if (!eligible.length) fail('This coupon does not apply to the items in your cart');
  const net = eligible.map((l) => round2(l.subtotal - l.promotionDiscount));
  const base = round2(net.reduce((a, b) => a + b, 0));
  if (base < coupon.minOrderValue) fail(`Eligible items must total at least ${coupon.minOrderValue}`);
  let discount = coupon.discountType === 'percentage' ? (base * coupon.discountValue) / 100 : coupon.discountValue;
  if (coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);
  allocate(Math.min(base, round2(discount)), net).forEach((d, i) => { eligible[i].couponDiscount = d; });
  return coupon;
}

async function matchingZones(address) {
  const zones = await DeliveryZone.find({ isActive: true, country: address.country });
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return zones.filter((z) =>
    (!z.states.length || z.states.some((s) => same(s, address.state)))
    && (!z.postalCodePrefixes.length || z.postalCodePrefixes.some((p) => address.postalCode.replace(/\s/g, '').startsWith(p))));
}

const lineWeight = (l) => (l.variant?.weightGrams ?? l.product?.weightGrams ?? 0) * l.quantity;

async function shippingOptions(address, lines) {
  const zones = await matchingZones(address);
  if (!zones.length) return [];
  const methods = await ShippingMethod.find({ isActive: true, zones: { $in: zones.map((z) => z._id) } }).sort({ baseCharge: 1 });
  const goods = round2(lines.reduce((s, l) => s + l.subtotal - l.promotionDiscount - l.couponDiscount, 0));
  const kg = lines.reduce((s, l) => s + lineWeight(l), 0) / 1000;
  return methods.map((m) => ({
    id: m._id, name: m.name, description: m.description, minDays: m.minDays, maxDays: m.maxDays, codAvailable: m.codAvailable,
    charge: m.freeAbove != null && goods >= m.freeAbove ? 0 : round2(m.baseCharge + m.chargePerKg * kg),
  }));
}

/**
 * The only place totals are calculated: cart, checkout validation and order creation all use it.
 * strict=true throws on a bad coupon; otherwise the problem is reported in couponError.
 */
async function quote({ user, items, couponCode, address, shippingMethodId, strict = false }) {
  const settings = await Setting.current();
  const lines = await loadLines(items, settings);
  const sellable = lines.filter((l) => !l.issues.some((i) => i.code === 'PRODUCT_UNAVAILABLE' || i.code === 'VARIANT_UNAVAILABLE'));
  await applyPromotions(sellable, user);

  let coupon = null;
  let couponError;
  if (couponCode) {
    try {
      coupon = await applyCoupon(couponCode, sellable, user);
    } catch (err) {
      if (strict || !(err instanceof ApiError)) throw err;
      couponError = err.message;
    }
  }

  for (const l of lines) {
    const net = round2(l.subtotal - l.promotionDiscount - l.couponDiscount);
    l.taxRate = l.product?.taxRate || 0;
    l.taxAmount = round2(settings.pricesIncludeTax ? net - net / (1 + l.taxRate / 100) : (net * l.taxRate) / 100);
    l.lineTotal = round2(settings.pricesIncludeTax ? net : net + l.taxAmount);
  }

  let options;
  let shipping = null;
  if (address) {
    options = await shippingOptions(address, sellable);
    if (shippingMethodId) shipping = options.find((o) => sameId(o.id, shippingMethodId)) || null;
  }

  const sum = (field) => round2(sellable.reduce((s, l) => s + l[field], 0));
  const totals = {
    subtotal: sum('subtotal'), promotionDiscount: sum('promotionDiscount'), couponDiscount: sum('couponDiscount'),
    tax: sum('taxAmount'), taxInclusive: settings.pricesIncludeTax, shippingCharge: shipping?.charge ?? 0,
  };
  totals.grandTotal = round2(sum('lineTotal') + totals.shippingCharge);
  return { settings, lines, coupon, couponError, options, shipping, totals };
}

/** Client-friendly form of a quote. */
function present(q) {
  return {
    currency: q.settings.currency,
    items: q.lines.map((l) => ({
      itemId: l.itemId,
      product: l.product && {
        id: l.product._id, name: l.product.name, slug: l.product.slug, status: l.product.status,
        imageUrl: l.variant?.imageUrl || primaryImage(l.product),
      },
      variant: l.variant && { id: l.variant._id, sku: l.variant.sku, attributes: l.variant.attributes },
      quantity: l.quantity, unitPrice: l.unitPrice, subtotal: l.subtotal, promotion: l.promotionName,
      promotionDiscount: l.promotionDiscount, couponDiscount: l.couponDiscount, taxAmount: l.taxAmount, lineTotal: l.lineTotal,
      availableQuantity: Math.max(0, l.available), issues: l.issues,
    })),
    coupon: q.coupon?.code ?? null,
    couponError: q.couponError,
    shippingOptions: q.options,
    shippingMethod: q.shipping,
    totals: q.totals,
    canCheckout: q.lines.length > 0 && !q.couponError && !q.lines.some((l) => l.issues.some((i) => i.blocking)),
  };
}

const primaryImage = (p) => (p.images.find((i) => i.isPrimary) || p.images[0])?.url;

module.exports = { quote, present, shippingOptions, primaryImage };
