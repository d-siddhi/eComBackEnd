const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const { PAYMENT_METHODS } = require('../config/constants');

const schema = new Schema({
  order: ref('Order', { required: true, index: true }),
  user: ref('User', { required: true, index: true }),
  method: { type: String, enum: PAYMENT_METHODS, required: true },
  provider: { type: String, required: true },
  providerReference: { type: String, required: true, unique: true },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true },
  status: { type: String, enum: ['initiated', 'pending', 'success', 'failed'], default: 'initiated', index: true },
  isOpen: { type: Boolean, default: true },
  failureReason: String,
  paidAt: Date,
  refundReserved: { type: Number, default: 0 },
  refundedAmount: { type: Number, default: 0 },
}, { timestamps: true });
// Only one payment attempt per order can be open at a time.
schema.index({ order: 1, isOpen: 1 }, { unique: true, partialFilterExpression: { isOpen: true } });

module.exports = model('Payment', schema);
