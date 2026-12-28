const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  product: ref('Product', { required: true }),
  user: ref('User', { required: true }),
  order: ref('Order', { required: true }),
  reviewerName: String,
  rating: { type: Number, required: true, min: 1, max: 5 },
  title: { type: String, trim: true, maxlength: 120 },
  comment: { type: String, trim: true, maxlength: 2000 },
  images: { type: [String], default: [] },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reportedBy: { type: [ref('User')], default: [], select: false },
  reportCount: { type: Number, default: 0 },
  moderatedBy: ref('User'),
  moderationNote: String,
}, { timestamps: true });
schema.index({ product: 1, user: 1 }, { unique: true });

module.exports = model('ProductReview', schema);
