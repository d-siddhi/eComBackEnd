const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

// One document per coupon and customer: "count" enforces the per-customer limit atomically.
const schema = new Schema({
  coupon: ref('Coupon', { required: true }),
  user: ref('User', { required: true }),
  count: { type: Number, default: 0 },
  orders: { type: [ref('Order')], default: [] },
}, { timestamps: true });
schema.index({ coupon: 1, user: 1 }, { unique: true });

module.exports = model('CouponRedemption', schema);
