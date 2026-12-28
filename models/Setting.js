const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

// Single document holding the business rules an administrator can change.
const schema = new Schema({
  key: { type: String, default: 'store', unique: true },
  storeName: { type: String, default: 'My Store' },
  supportEmail: String,
  supportPhone: String,
  taxRegistrationNumber: String,
  currency: { type: String, default: 'INR', uppercase: true, minlength: 3, maxlength: 3 },
  timezone: { type: String, default: 'Asia/Kolkata' },
  pricesIncludeTax: { type: Boolean, default: true },
  codEnabled: { type: Boolean, default: true },
  codMaxOrderValue: { type: Number, default: 50000, min: 0 },
  maxQuantityPerItem: { type: Number, default: 10, min: 1 },
  reservationMinutes: { type: Number, default: 30, min: 1 },
  returnWindowDays: { type: Number, default: 7, min: 0 },
  customerCancellableStatuses: { type: [{ type: String, enum: ['placed', 'confirmed', 'processing', 'packed'] }], default: ['placed', 'confirmed'] },
  requireVerifiedEmailToOrder: { type: Boolean, default: false },
  autoApproveReviews: { type: Boolean, default: false },
}, { timestamps: true });

schema.statics.current = function current() {
  return this.findOneAndUpdate({ key: 'store' }, {}, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
};

module.exports = model('Setting', schema);
