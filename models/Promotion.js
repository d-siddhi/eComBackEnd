const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  name: { type: String, required: true, trim: true },
  ...require('./discountFields'),
  bannerUrl: String,
}, { timestamps: true });
schema.index({ isActive: 1, startsAt: 1, endsAt: 1 });

module.exports = model('Promotion', schema);
