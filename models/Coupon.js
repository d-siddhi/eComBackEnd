const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  ...require('./discountFields'),
  minOrderValue: { type: Number, default: 0, min: 0 },
  maxDiscount: { type: Number, min: 0 },
  usageLimit: { type: Number, min: 1 },
  perUserLimit: { type: Number, default: 1, min: 1 },
  usedCount: { type: Number, default: 0 },
  combinableWithPromotions: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = model('Coupon', schema);
