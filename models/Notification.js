const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  user: ref('User', { required: true, index: true }),
  type: { type: String, required: true },
  title: { type: String, required: true },
  message: String,
  resourceType: String,
  resourceId: String,
  readAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = model('Notification', schema);
