const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  name: { type: String, required: true, trim: true },
  description: String,
  zones: { type: [ref('DeliveryZone')], default: [] },
  baseCharge: { type: Number, required: true, min: 0 },
  chargePerKg: { type: Number, default: 0, min: 0 },
  freeAbove: { type: Number, min: 0 },
  minDays: { type: Number, default: 2, min: 0 },
  maxDays: { type: Number, default: 7, min: 0 },
  codAvailable: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = model('ShippingMethod', schema);
