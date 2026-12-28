const { z, id, optText, money, int, bool, list, dateString } = require('./common');
const { PAYMENT_METHODS, ORDER_TRANSITIONS } = require('../config/constants');
const { address } = require('./auth.validator');

const variant = id.nullable().optional();
const quantity = int(1, 1000);
const cartItem = z.strictObject({ product: id, variant, quantity });
const code = z.string().trim().min(2).max(40);
const oneAddress = (o) => !!o.addressId !== !!o.address;
const oneAddressMessage = 'Send either addressId or address';
const orderStatus = z.enum(Object.keys(ORDER_TRANSITIONS));

module.exports = {
  cartItem,
  cartItemPatch: z.strictObject({ quantity: quantity.optional(), variant: id.optional() }).refine((o) => Object.keys(o).length, 'Provide quantity or variant'),
  cartMerge: z.strictObject({ items: z.array(cartItem).min(1).max(100) }),
  coupon: z.strictObject({ code }),
  wishlistItem: z.strictObject({ product: id, variant }),
  moveToCart: z.strictObject({ variant, quantity: quantity.optional() }),
  checkout: z.strictObject({ addressId: id.optional(), address: address.optional(), shippingMethodId: id.optional() }).refine(oneAddress, oneAddressMessage),
  order: z.strictObject({
    addressId: id.optional(), address: address.optional(), shippingMethodId: id, paymentMethod: z.enum(PAYMENT_METHODS),
    expectedTotal: money.optional(), customerNote: optText(500), isGift: bool.optional(), giftMessage: optText(300),
  }).refine(oneAddress, oneAddressMessage),
  orderList: list({
    status: orderStatus.optional(), paymentStatus: z.string().max(30).optional(), q: optText(100), from: dateString.optional(), to: dateString.optional(),
  }),
  // Shipped and later statuses are driven by the shipment, so the two can never disagree.
  orderStatus: z.strictObject({ status: z.enum(['confirmed', 'processing', 'packed', 'cancelled']), note: optText(500) })
    .refine((o) => o.status !== 'cancelled' || o.note, { message: 'Give a reason when cancelling', path: ['note'] }),
  cancel: z.strictObject({ reason: z.string().trim().min(3).max(500) }),
};
