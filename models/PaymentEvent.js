const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  provider: { type: String, required: true },
  eventId: { type: String, required: true },
  type: { type: String, required: true },
  payment: ref('Payment', { index: true }),
  providerReference: String,
  amount: Number,
  currency: String,
  processedAt: { type: Date, default: null },
  error: String,
}, { timestamps: true });
schema.index({ provider: 1, eventId: 1 }, { unique: true });

module.exports = model('PaymentEvent', schema);
