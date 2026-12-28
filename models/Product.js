const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  slug: { type: String, required: true, unique: true },
  sku: { type: String, required: true, unique: true, uppercase: true, trim: true },
  shortDescription: { type: String, maxlength: 500 },
  description: { type: String, default: '' },
  category: ref('Category', { required: true, index: true }),
  brand: ref('Brand', { index: true }),
  // Empty for products the store sells itself.
  seller: ref('User', { index: true }),
  images: { type: [{ _id: false, url: { type: String, required: true }, alt: String, isPrimary: { type: Boolean, default: false } }], default: [] },
  attributes: { type: [{ _id: false, name: String, value: String }], default: [] },
  keywords: { type: [String], default: [] },
  price: { type: Number, required: true, min: 0 },
  compareAtPrice: { type: Number, min: 0 },
  costPrice: { type: Number, min: 0, select: false },
  taxRate: { type: Number, default: 0, min: 0, max: 100 },
  hsnCode: String,
  hasVariants: { type: Boolean, default: false },
  weightGrams: { type: Number, default: 0, min: 0 },
  dimensionsCm: { length: Number, width: Number, height: Number },
  warranty: String,
  isReturnable: { type: Boolean, default: true },
  returnWindowDays: { type: Number, min: 0 },
  isFeatured: { type: Boolean, default: false },
  status: { type: String, enum: ['draft', 'active', 'inactive'], default: 'draft', index: true },
  ratingAverage: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
  soldCount: { type: Number, default: 0 },
  metaTitle: String,
  metaDescription: String,
  createdBy: ref('User'),
  updatedBy: ref('User'),
}, { timestamps: true });
schema.index({ status: 1, price: 1 });
schema.index({ status: 1, createdAt: -1 });
schema.index({ status: 1, soldCount: -1 });
schema.index({ 'attributes.name': 1, 'attributes.value': 1 });

module.exports = model('Product', schema);
