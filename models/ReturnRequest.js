const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const { RETURN_TRANSITIONS } = require('../config/constants');

const statuses = Object.keys(RETURN_TRANSITIONS);
const item = new Schema({
  orderItem: { type: Schema.Types.ObjectId, required: true },
  product: ref('Product', { required: true }),
  variant: ref('ProductVariant', { default: null }),
  name: String,
  sku: String,
  quantity: { type: Number, required: true, min: 1 },
  reason: { type: String, enum: ['damaged', 'defective', 'wrong_item', 'not_as_described', 'size_or_fit', 'changed_mind', 'other'], required: true },
  refundAmount: { type: Number, default: 0 },
  acceptedQuantity: Number,
  restockedQuantity: Number,
  condition: String,
});
const schema = new Schema({
  returnNumber: { type: String, required: true, unique: true },
  order: ref('Order', { required: true, index: true }),
  user: ref('User', { required: true, index: true }),
  type: { type: String, enum: ['refund', 'replacement'], required: true },
  items: { type: [item], required: true },
  description: { type: String, maxlength: 1000 },
  images: { type: [String], default: [] },
  status: { type: String, enum: statuses, default: 'requested', index: true },
  statusHistory: {
    type: [{ _id: false, status: { type: String, enum: statuses }, note: String, changedBy: ref('User'), changedAt: { type: Date, default: Date.now } }],
    default: [],
  },
  decisionNote: String,
  decidedBy: ref('User'),
  refund: ref('Refund'),
  replacementCourier: String,
  replacementTrackingNumber: String,
  completedAt: Date,
}, { timestamps: true });

module.exports = model('ReturnRequest', schema);
