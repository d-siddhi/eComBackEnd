const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  product: ref('Product', { required: true }),
  variant: ref('ProductVariant', { default: null }),
  onHand: { type: Number, default: 0, min: 0 },
  reserved: { type: Number, default: 0, min: 0 },
  lowStockThreshold: { type: Number, default: 5, min: 0 },
  warehouseLocation: { type: String, trim: true },
}, { timestamps: true, toJSON: { virtuals: true }, id: false });
schema.index({ product: 1, variant: 1 }, { unique: true });
schema.virtual('available').get(function available() { return this.onHand - this.reserved; });

module.exports = model('Inventory', schema);
