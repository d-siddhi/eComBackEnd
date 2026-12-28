const ApiError = require('../utils/ApiError');
const { sameId } = require('../utils/helpers');
const { Cart, Wishlist, Product, ProductVariant, Setting, Inventory } = require('../models');
const pricing = require('../services/pricing.service');
const { findVisible } = require('../services/order.service');

const findCart = async (userId) => (await Cart.findOne({ user: userId })) || new Cart({ user: userId });
const findWishlist = async (userId) => (await Wishlist.findOne({ user: userId })) || new Wishlist({ user: userId });

async function sendCart(req, res, cart, status = 200, extra = {}) {
  const q = await pricing.quote({ user: req.user, items: cart.items, couponCode: cart.couponCode });
  res.status(status).json({ success: true, data: { ...pricing.present(q), couponCode: cart.couponCode ?? null, ...extra } });
}

/** Adds an item after checking the option, stock and quantity limit. */
async function putInCart(cart, { product, variant = null, quantity }) {
  const existing = cart.items.find((i) => sameId(i.product, product) && sameId(i.variant, variant));
  const wanted = (existing?.quantity || 0) + quantity;
  const price = await checkItem(product, variant, wanted);
  if (existing) Object.assign(existing, { quantity: wanted, priceWhenAdded: price });
  else {
    if (cart.items.length >= 100) throw ApiError.conflict('Your cart is full', 'CART_FULL');
    cart.items.push({ product, variant, quantity, priceWhenAdded: price });
  }
}

/** Adds what it can and reports the rest, so one unavailable item does not lose the others. */
async function putAllInCart(cart, items) {
  const skipped = [];
  for (const item of items) {
    try {
      await putInCart(cart, item);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      skipped.push({ ...item, code: err.code, message: err.message });
    }
  }
  await cart.save();
  return skipped;
}

async function checkItem(productId, variantId, quantity) {
  const [settings, product, variant, stock] = await Promise.all([
    Setting.current(), Product.findOne({ _id: productId, status: 'active' }),
    variantId ? ProductVariant.findOne({ _id: variantId, product: productId, status: 'active' }) : null,
    Inventory.findOne({ product: productId, variant: variantId }),
  ]);
  if (!product) throw ApiError.notFound('Product');
  if (product.hasVariants && !variantId) throw ApiError.badRequest('Please choose an option for this product', 'VARIANT_REQUIRED');
  if (variantId && !variant) throw ApiError.badRequest('The selected option is not available', 'VARIANT_UNAVAILABLE');
  if (quantity > settings.maxQuantityPerItem) throw ApiError.badRequest(`Maximum ${settings.maxQuantityPerItem} per item`, 'QUANTITY_LIMIT');
  const available = stock ? stock.onHand - stock.reserved : 0;
  if (available < quantity) throw ApiError.conflict(available > 0 ? `Only ${available} left in stock` : 'Out of stock', 'INSUFFICIENT_STOCK', { available });
  return variant?.price ?? product.price;
}

function findItem(doc, id) {
  const item = doc.items.id(id);
  if (!item) throw ApiError.notFound('Item');
  return item;
}

async function wishlistView(wishlist) {
  const q = await pricing.quote({ user: { customerGroup: '' }, items: wishlist.items.map((i) => ({ ...i.toObject(), quantity: 1 })) });
  return pricing.present(q).items.map(({ itemId, product, variant, unitPrice, availableQuantity, issues }) => ({
    itemId, product, variant, unitPrice, availableQuantity, issues,
    isAvailable: !issues.some((i) => i.blocking && i.code !== 'VARIANT_REQUIRED'),
  }));
}

module.exports = {
  async getCart(req, res) {
    await sendCart(req, res, await findCart(req.user._id));
  },
  async addCartItem(req, res) {
    const cart = await findCart(req.user._id);
    await putInCart(cart, req.body);
    await cart.save();
    await sendCart(req, res, cart, 201);
  },
  async updateCartItem(req, res) {
    const cart = await findCart(req.user._id);
    const item = findItem(cart, req.params.id);
    const variant = req.body.variant ?? item.variant;
    if (cart.items.some((i) => i !== item && sameId(i.product, item.product) && sameId(i.variant, variant))) {
      throw ApiError.conflict('That option is already in your cart', 'DUPLICATE_ITEM');
    }
    const quantity = req.body.quantity ?? item.quantity;
    const priceWhenAdded = await checkItem(item.product, variant, quantity);
    item.set({ variant, quantity, priceWhenAdded });
    await cart.save();
    await sendCart(req, res, cart);
  },
  async removeCartItem(req, res) {
    const cart = await findCart(req.user._id);
    findItem(cart, req.params.id).deleteOne();
    await cart.save();
    await sendCart(req, res, cart);
  },
  async clearCart(req, res) {
    const cart = await findCart(req.user._id);
    cart.items = [];
    cart.couponCode = undefined;
    await cart.save();
    await sendCart(req, res, cart);
  },
  /** The browser keeps a visitor's cart and sends it here after sign-in. */
  async mergeGuestCart(req, res) {
    const cart = await findCart(req.user._id);
    const skipped = await putAllInCart(cart, req.body.items);
    await sendCart(req, res, cart, 200, { skipped });
  },
  /** Puts the items of a past order in the cart at today's prices. */
  async buyAgain(req, res) {
    const order = await findVisible(req.params.id, req.user, false);
    const cart = await findCart(req.user._id);
    const names = new Map(order.items.map((i) => [String(i.product), i.name]));
    const skipped = await putAllInCart(cart, order.items.map(({ product, variant, quantity }) => ({ product, variant, quantity })));
    await sendCart(req, res, cart, 200, { added: order.items.length - skipped.length, skipped: skipped.map((s) => ({ ...s, name: names.get(String(s.product)), ...(s.code === 'NOT_FOUND' && { message: 'It is no longer sold' }) })) });
  },
  async applyCouponToCart(req, res) {
    const cart = await findCart(req.user._id);
    await pricing.quote({ user: req.user, items: cart.items, couponCode: req.body.code, strict: true });
    cart.couponCode = req.body.code;
    await cart.save();
    await sendCart(req, res, cart);
  },
  async removeCouponFromCart(req, res) {
    const cart = await findCart(req.user._id);
    cart.couponCode = undefined;
    await cart.save();
    await sendCart(req, res, cart);
  },
  async validateCoupon(req, res) {
    const cart = await findCart(req.user._id);
    const q = await pricing.quote({ user: req.user, items: cart.items, couponCode: req.body.code, strict: true });
    res.json({ success: true, data: { code: q.coupon.code, description: q.coupon.description, couponDiscount: q.totals.couponDiscount, totals: q.totals } });
  },

  async getWishlist(req, res) {
    res.json({ success: true, data: await wishlistView(await findWishlist(req.user._id)) });
  },
  async addWishlistItem(req, res) {
    const { product: productId, variant: variantId = null } = req.body;
    const [product, variant, wishlist] = await Promise.all([
      Product.findOne({ _id: productId, status: 'active' }), variantId && ProductVariant.findOne({ _id: variantId, product: productId }), findWishlist(req.user._id),
    ]);
    if (!product || (variantId && !variant)) throw ApiError.notFound('Product');
    if (!wishlist.items.some((i) => sameId(i.product, productId) && sameId(i.variant, variantId))) {
      if (wishlist.items.length >= 200) throw ApiError.conflict('Your wishlist is full', 'WISHLIST_FULL');
      wishlist.items.push({ product: productId, variant: variantId, priceWhenAdded: variant?.price ?? product.price });
      await wishlist.save();
    }
    res.status(201).json({ success: true, data: await wishlistView(wishlist) });
  },
  async removeWishlistItem(req, res) {
    const wishlist = await findWishlist(req.user._id);
    findItem(wishlist, req.params.id).deleteOne();
    await wishlist.save();
    res.json({ success: true, data: await wishlistView(wishlist) });
  },
  async moveWishlistItemToCart(req, res) {
    const wishlist = await findWishlist(req.user._id);
    const item = findItem(wishlist, req.params.id);
    const cart = await findCart(req.user._id);
    await putInCart(cart, { product: item.product, variant: req.body.variant ?? item.variant, quantity: req.body.quantity ?? 1 });
    await cart.save();
    item.deleteOne();
    await wishlist.save();
    await sendCart(req, res, cart);
  },
};
