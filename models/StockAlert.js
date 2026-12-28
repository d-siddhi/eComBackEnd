const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

// Someone waiting for a product to come back. Removed as soon as they have been told.
const schema = new Schema({
  user: ref('User', { required: true }),
  product: ref('Product', { required: true }),
  // Empty means any option of the product.
  variant: ref('ProductVariant', { default: null }),
}, { timestamps: true });
schema.index({ user: 1, product: 1, variant: 1 }, { unique: true });
schema.index({ product: 1 });

module.exports = model('StockAlert', schema);
