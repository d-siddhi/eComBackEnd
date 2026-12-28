const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  title: { type: String, required: true, trim: true },
  subtitle: String,
  imageUrl: { type: String, required: true },
  mobileImageUrl: String,
  linkUrl: String,
  position: { type: String, enum: ['hero', 'middle', 'footer'], default: 'hero' },
  sortOrder: { type: Number, default: 0 },
  startsAt: Date,
  endsAt: Date,
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = model('Banner', schema);
