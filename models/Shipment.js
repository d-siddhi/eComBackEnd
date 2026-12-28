const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const { SHIPMENT_TRANSITIONS } = require('../config/constants');

const statuses = Object.keys(SHIPMENT_TRANSITIONS);
const schema = new Schema({
  shipmentNumber: { type: String, required: true, unique: true },
  order: ref('Order', { required: true, unique: true }),
  deliveryPartner: ref('User', { index: true }),
  courier: { type: String, required: true, trim: true },
  trackingNumber: { type: String, trim: true, index: true },
  trackingUrl: String,
  packageCount: { type: Number, default: 1, min: 1 },
  weightGrams: { type: Number, min: 0 },
  status: { type: String, enum: statuses, default: 'created', index: true },
  events: {
    type: [{ _id: false, status: String, location: String, note: String, at: { type: Date, default: Date.now }, by: ref('User') }],
    default: [],
  },
  deliveryAttempts: { type: Number, default: 0 },
  exceptionReason: String,
  estimatedDeliveryAt: Date,
  dispatchedAt: Date,
  deliveredAt: Date,
  createdBy: ref('User'),
}, { timestamps: true });

module.exports = model('Shipment', schema);
