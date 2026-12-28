const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const { ORDER_TRANSITIONS, PAYMENT_METHODS } = require('../config/constants');

const statuses = Object.keys(ORDER_TRANSITIONS);
const item = new Schema({
  product: ref('Product', { required: true }),
  variant: ref('ProductVariant', { default: null }),
  category: ref('Category'),
  seller: ref('User'),
  name: { type: String, required: true },
  sku: { type: String, required: true },
  attributes: { type: [{ _id: false, name: String, value: String }], default: [] },
  imageUrl: String,
  unitPrice: { type: Number, required: true },
  quantity: { type: Number, required: true, min: 1 },
  promotionDiscount: { type: Number, default: 0 },
  couponDiscount: { type: Number, default: 0 },
  taxRate: { type: Number, default: 0 },
  taxAmount: { type: Number, default: 0 },
  lineTotal: { type: Number, required: true },
  isReturnable: { type: Boolean, default: true },
  returnWindowDays: Number,
  returnableQuantity: { type: Number, required: true, min: 0 },
});
const schema = new Schema({
  orderNumber: { type: String, required: true, unique: true },
  user: ref('User', { required: true }),
  idempotencyKey: { type: String, required: true, select: false },
  customer: { name: String, email: String, phone: String },
  items: { type: [item], required: true },
  shippingAddress: {
    recipientName: String, phone: String, alternatePhone: String, line1: String, line2: String, landmark: String,
    city: String, state: String, postalCode: String, country: String, deliveryInstructions: String,
  },
  shippingMethod: { id: ref('ShippingMethod'), name: String, minDays: Number, maxDays: Number },
  estimatedDeliveryAt: Date,
  currency: { type: String, required: true },
  totals: {
    subtotal: Number, promotionDiscount: Number, couponDiscount: Number,
    shippingCharge: Number, tax: Number, taxInclusive: Boolean, grandTotal: Number,
  },
  coupon: { id: ref('Coupon'), code: String },
  paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'failed', 'partially_refunded', 'refunded'], default: 'pending', index: true },
  payment: ref('Payment'),
  reservationExpiresAt: { type: Date, index: true },
  status: { type: String, enum: statuses, default: 'placed', index: true },
  statusHistory: {
    type: [{ _id: false, status: { type: String, enum: statuses }, note: String, changedBy: ref('User'), changedAt: { type: Date, default: Date.now } }],
    default: [],
  },
  customerNote: { type: String, maxlength: 500 },
  isGift: { type: Boolean, default: false },
  giftMessage: { type: String, maxlength: 300 },
  cancelReason: String,
  cancelledAt: Date,
  deliveredAt: Date,
}, { timestamps: true });
schema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ user: 1, createdAt: -1 });
schema.index({ 'items.seller': 1, createdAt: -1 });
schema.index({ createdAt: -1 });

module.exports = model('Order', schema);
