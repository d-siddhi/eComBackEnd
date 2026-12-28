const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  user: ref('User', { required: true, index: true }),
  refreshTokenHash: { type: String, required: true, unique: true },
  previousTokenHash: { type: String, index: true },
  userAgent: String,
  ipAddress: String,
  lastUsedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = model('Session', schema);
