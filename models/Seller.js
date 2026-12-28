const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

// The shop of one seller, from application to approval. The seller role follows its status.
const schema = new Schema({
  user: ref('User', { required: true, unique: true }),
  shopName: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 1000 },
  phone: { type: String, required: true, trim: true },
  city: { type: String, required: true, trim: true },
  taxNumber: { type: String, trim: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true },
  decisionNote: String,
  decidedBy: ref('User'),
  decidedAt: Date,
}, { timestamps: true });
// Names that differ only in capitals count as the same shop.
schema.index({ shopName: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

module.exports = model('Seller', schema);
