const { z, id, text, optText, money, int, bool, date, dateString, url, queryBool, list, patch } = require('./common');
const { DELIVERY_STATUSES, SHIPMENT_TRANSITIONS, RETURN_TRANSITIONS, TICKET_TRANSITIONS } = require('../config/constants');

const keys = (o) => z.enum(Object.keys(o));
const range = { from: dateString.optional(), to: dateString.optional() };
const images = z.array(url).max(5).optional();

const discount = {
  description: optText(500), discountType: z.enum(['percentage', 'fixed']), discountValue: z.number().positive().max(1e9),
  startsAt: date, endsAt: date, products: z.array(id).max(500).optional(), categories: z.array(id).max(200).optional(),
  customerGroups: z.array(text(50)).max(50).optional(), isActive: bool.optional(),
};
const coupon = z.strictObject({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,40}$/, 'Use letters, numbers, dashes or underscores'), ...discount,
  minOrderValue: money.optional(), maxDiscount: money.nullable().optional(), usageLimit: int(1, 1e9).nullable().optional(),
  perUserLimit: int(1, 1e6).optional(), combinableWithPromotions: bool.optional(),
});
const promotion = z.strictObject({ name: text(150), ...discount, bannerUrl: url.optional() });
const zone = z.strictObject({
  name: text(100), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/), states: z.array(text(80)).max(100).optional(),
  postalCodePrefixes: z.array(z.string().trim().regex(/^[A-Za-z0-9]{1,10}$/)).max(5000).optional(), isActive: bool.optional(),
});
const days = int(0, 365).optional();
const method = z.strictObject({
  name: text(100), description: optText(300), zones: z.array(id).min(1), baseCharge: money, chargePerKg: money.optional(),
  freeAbove: money.nullable().optional(), minDays: days, maxDays: days, codAvailable: bool.optional(), isActive: bool.optional(),
});
const settings = z.strictObject({
  storeName: text(120), supportEmail: z.email(), supportPhone: text(30), taxRegistrationNumber: optText(40),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  timezone: z.string().refine((t) => { try { return !!new Intl.DateTimeFormat('en', { timeZone: t }); } catch { return false; } }, 'Unknown timezone'),
  pricesIncludeTax: bool, codEnabled: bool, codMaxOrderValue: money, maxQuantityPerItem: int(1, 1000), reservationMinutes: int(1, 10080),
  returnWindowDays: int(0, 365), customerCancellableStatuses: z.array(z.enum(['placed', 'confirmed', 'processing', 'packed'])),
  requireVerifiedEmailToOrder: bool, autoApproveReviews: bool,
});

const shipmentStatus = (status) => z.strictObject({ status, location: optText(150), note: optText(500) })
  .refine((o) => o.status !== 'failed_delivery' || o.note, { message: 'Give a reason for the failed delivery', path: ['note'] });

module.exports = {
  // Inventory
  inventoryList: list({ product: id.optional(), lowStock: queryBool.optional() }),
  inventoryPatch: patch(z.strictObject({ lowStockThreshold: int(0, 1e6), warehouseLocation: optText(100) })),
  movement: z.strictObject({
    product: id, variant: id.nullable().optional(), type: z.enum(['receipt', 'adjustment', 'damage', 'return']),
    quantity: int(-1e6, 1e6).refine((n) => n !== 0, 'Quantity cannot be zero'), reason: text(300), supplier: optText(120),
    unitCost: money.optional(), referenceId: optText(100),
  }),
  movementList: list({ product: id.optional(), type: optText(20), ...range }),
  // Payments
  initiate: z.strictObject({ orderId: id }),
  paymentList: list({ status: optText(20), method: optText(20), ...range }),
  refund: z.strictObject({ paymentId: id, amount: money.refine((n) => n > 0, 'Must be greater than 0'), reason: text(500), returnRequest: id.optional() }),
  refundList: list({ status: optText(20), ...range }),
  refundDecision: z.strictObject({ decision: z.enum(['approve', 'reject']), note: optText(500), reference: optText(100) }),
  simulate: z.strictObject({ outcome: z.enum(['success', 'failed']) }),
  // Promotions and shipping
  coupon, couponPatch: patch(coupon), promotion, promotionPatch: patch(promotion), zone, zonePatch: patch(zone), method, methodPatch: patch(method),
  shippingOptions: z.object({ country: z.string().trim().toUpperCase().length(2), state: text(80), postalCode: text(12) }),
  shipment: z.strictObject({
    orderId: id, courier: text(100), trackingNumber: optText(100), trackingUrl: url.optional(), packageCount: int(1, 1000).optional(),
    weightGrams: z.number().min(0).optional(), estimatedDeliveryAt: date.optional(), deliveryPartner: id.optional(),
  }),
  shipmentPatch: patch(z.strictObject({ courier: text(100), trackingNumber: text(100), trackingUrl: url, estimatedDeliveryAt: date })),
  shipmentStatus: shipmentStatus(keys(SHIPMENT_TRANSITIONS).exclude(['created', 'cancelled'])),
  assign: z.strictObject({ deliveryPartner: id.nullable() }),
  deliveryStatus: shipmentStatus(z.enum(DELIVERY_STATUSES)),
  deliveryList: list({ view: z.enum(['open', 'done']).default('open') }),
  shipmentList: list({ status: keys(SHIPMENT_TRANSITIONS).optional(), q: optText(100) }),
  // Returns
  return: z.strictObject({
    orderId: id, type: z.enum(['refund', 'replacement']), description: optText(1000), images,
    items: z.array(z.strictObject({
      orderItem: id, quantity: int(1, 1000),
      reason: z.enum(['damaged', 'defective', 'wrong_item', 'not_as_described', 'size_or_fit', 'changed_mind', 'other']),
    })).min(1),
  }),
  returnList: list({ status: keys(RETURN_TRANSITIONS).optional(), order: id.optional() }),
  returnInfo: z.strictObject({ description: text(1000), images }),
  returnDecision: z.strictObject({ decision: z.enum(['under_review', 'info_requested', 'approved', 'rejected']), note: optText(500) })
    .refine((o) => !['rejected', 'info_requested'].includes(o.decision) || o.note, { message: 'Explain this decision to the customer', path: ['note'] }),
  note: z.strictObject({ note: optText(500) }),
  inspect: z.strictObject({
    items: z.array(z.strictObject({ itemId: id, acceptedQuantity: int(0, 1000), restockQuantity: int(0, 1000), condition: text(300) })).min(1), note: optText(500),
  }),
  replacement: z.strictObject({ courier: text(100), trackingNumber: text(100), note: optText(500) }),
  // Support and reviews
  ticket: z.strictObject({
    subject: text(200), message: text(5000), order: id.optional(), attachments: images,
    category: z.enum(['order', 'payment', 'delivery', 'return', 'product', 'account', 'other']).optional(),
  }),
  ticketList: list({ status: keys(TICKET_TRANSITIONS).optional(), assignedTo: id.optional(), priority: optText(20) }),
  ticketMessage: z.strictObject({ message: text(5000), attachments: images, isInternal: bool.optional() }),
  ticketPatch: patch(z.strictObject({ status: keys(TICKET_TRANSITIONS).exclude(['open']), assignedTo: id, priority: z.enum(['low', 'normal', 'high', 'urgent']) })),
  review: z.strictObject({ rating: int(1, 5), title: optText(120), comment: optText(2000), images }),
  reviewList: list({ sort: z.enum(['newest', 'highest', 'lowest']).default('newest') }),
  reviewQueue: list({ status: z.enum(['pending', 'approved', 'rejected']).optional(), reported: queryBool.optional() }),
  moderation: z.strictObject({ status: z.enum(['approved', 'rejected']), note: optText(500) }),
  // Administration
  settings: patch(settings),
  report: z.object({
    ...range, product: id.optional(), category: id.optional(), status: optText(30), format: z.enum(['json', 'csv']).default('json'),
  }),
  auditList: list({ action: optText(60), resourceType: optText(40), resourceId: optText(60), actor: id.optional(), ...range }),
  plainList: list(),
};
