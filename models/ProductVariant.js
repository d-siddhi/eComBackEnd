const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  product: ref('Product', { required: true, index: true }),
  sku: { type: String, required: true, unique: true, uppercase: true, trim: true },
  attributes: { type: [{ _id: false, name: { type: String, required: true }, value: { type: String, required: true } }], default: [] },
  price: { type: Number, min: 0 },
  compareAtPrice: { type: Number, min: 0 },
  barcode: String,
  imageUrl: String,
  weightGrams: { type: Number, min: 0 },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
}, { timestamps: true });
schema.index({ 'attributes.name': 1, 'attributes.value': 1 });

module.exports = model('ProductVariant', schema);
