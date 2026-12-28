const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  country: { type: String, required: true, uppercase: true, minlength: 2, maxlength: 2 },
  states: { type: [String], default: [] },
  postalCodePrefixes: { type: [String], default: [] },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = model('DeliveryZone', schema);
