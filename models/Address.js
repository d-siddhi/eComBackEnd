const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  user: ref('User', { required: true, index: true }),
  label: { type: String, enum: ['home', 'work', 'other'], default: 'home' },
  recipientName: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  alternatePhone: { type: String, trim: true },
  line1: { type: String, required: true, trim: true },
  line2: { type: String, trim: true },
  landmark: { type: String, trim: true },
  city: { type: String, required: true, trim: true },
  state: { type: String, required: true, trim: true },
  postalCode: { type: String, required: true, trim: true },
  country: { type: String, required: true, uppercase: true, default: 'IN', minlength: 2, maxlength: 2 },
  deliveryInstructions: { type: String, trim: true },
  isDefault: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = model('Address', schema);
