const { Schema } = require('mongoose');

const refs = (name) => ({ type: [{ type: Schema.Types.ObjectId, ref: name }], default: [] });

/** Fields shared by coupons (code required) and promotions (applied automatically). */
module.exports = {
  description: String,
  discountType: { type: String, enum: ['percentage', 'fixed'], required: true },
  discountValue: {
    type: Number, required: true, min: 0.01,
    validate: { validator(v) { return this.discountType !== 'percentage' || v <= 100; }, message: 'Percentage cannot exceed 100' },
  },
  startsAt: { type: Date, required: true },
  endsAt: {
    type: Date, required: true,
    validate: { validator(v) { return v > this.startsAt; }, message: 'endsAt must be after startsAt' },
  },
  products: refs('Product'),
  categories: refs('Category'),
  customerGroups: { type: [String], default: [] },
  isActive: { type: Boolean, default: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
};
