const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const item = new Schema({
  product: ref('Product', { required: true }),
  variant: ref('ProductVariant', { default: null }),
  priceWhenAdded: Number,
  addedAt: { type: Date, default: Date.now },
});
const schema = new Schema({
  user: ref('User', { required: true, unique: true }),
  items: { type: [item], default: [] },
}, { timestamps: true, optimisticConcurrency: true });

module.exports = model('Wishlist', schema);
