const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true },
  description: String,
  parent: ref('Category', { default: null, index: true }),
  ancestors: { type: [ref('Category')], default: [], index: true },
  imageUrl: String,
  sortOrder: { type: Number, default: 0 },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  metaTitle: String,
  metaDescription: String,
}, { timestamps: true });

module.exports = model('Category', schema);
