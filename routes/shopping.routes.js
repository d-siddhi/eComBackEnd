const router = require('../utils/createRouter')();
const { authenticate, allow, becomeBuyer } = require('../middleware/auth');
const validate = require('../middleware/validate');
const v = require('../validators/shopping.validator');
const cart = require('../controllers/cart.controller');
const orders = require('../controllers/order.controller');

router.get('/cart', authenticate, cart.getCart);
router.delete('/cart', authenticate, cart.clearCart);
router.post('/cart/items', authenticate, validate({ body: v.cartItem }), cart.addCartItem);
router.patch('/cart/items/:id', authenticate, validate({ body: v.cartItemPatch }), cart.updateCartItem);
router.delete('/cart/items/:id', authenticate, cart.removeCartItem);
router.post('/cart/merge', authenticate, validate({ body: v.cartMerge }), cart.mergeGuestCart);
router.post('/cart/coupon', authenticate, validate({ body: v.coupon }), cart.applyCouponToCart);
router.delete('/cart/coupon', authenticate, cart.removeCouponFromCart);
router.post('/coupons/validate', authenticate, validate({ body: v.coupon }), cart.validateCoupon);

router.get('/wishlist', authenticate, cart.getWishlist);
router.post('/wishlist/items', authenticate, validate({ body: v.wishlistItem }), cart.addWishlistItem);
router.delete('/wishlist/items/:id', authenticate, cart.removeWishlistItem);
router.post('/wishlist/items/:id/move-to-cart', authenticate, validate({ body: v.moveToCart }), cart.moveWishlistItemToCart);

router.post('/checkout/validate', authenticate, validate({ body: v.checkout }), becomeBuyer, orders.validateCheckout);
router.post('/orders', authenticate, validate({ body: v.order }), becomeBuyer, orders.placeOrder);
router.get('/orders', authenticate, validate({ query: v.orderList }), orders.listOrders);
router.get('/orders/:id', authenticate, orders.getOrder);
router.post('/orders/:id/cancel', authenticate, validate({ body: v.cancel }), orders.cancelMyOrder);
router.patch('/orders/:id/status', authenticate, allow('orders.process'), validate({ body: v.orderStatus }), orders.updateOrderStatus);

module.exports = router;
