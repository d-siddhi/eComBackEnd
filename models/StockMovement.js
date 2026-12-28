const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  inventory: ref('Inventory', { required: true, index: true }),
  product: ref('Product', { required: true, index: true }),
  variant: ref('ProductVariant', { default: null }),
  type: { type: String, enum: ['receipt', 'adjustment', 'damage', 'return', 'reserve', 'release', 'sale'], required: true },
  quantity: { type: Number, required: true },
  onHandAfter: Number,
  reservedAfter: Number,
  reason: String,
  referenceType: String,
  referenceId: String,
  supplier: String,
  unitCost: { type: Number, min: 0 },
  actor: ref('User'),
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ createdAt: -1 });

module.exports = model('StockMovement', schema);
