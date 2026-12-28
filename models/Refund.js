const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  refundNumber: { type: String, required: true, unique: true },
  payment: ref('Payment', { required: true, index: true }),
  order: ref('Order', { required: true, index: true }),
  returnRequest: ref('ReturnRequest'),
  amount: { type: Number, required: true, min: 0.01 },
  currency: { type: String, required: true },
  reason: { type: String, required: true },
  status: { type: String, enum: ['requested', 'processing', 'success', 'failed', 'rejected'], default: 'requested', index: true },
  providerReference: String,
  requestedBy: ref('User'),
  decidedBy: ref('User'),
  decisionNote: String,
  decidedAt: Date,
  completedAt: Date,
  lastError: { type: String, default: null },
}, { timestamps: true });

module.exports = model('Refund', schema);
