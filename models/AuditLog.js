const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const schema = new Schema({
  actor: ref('User', { index: true }),
  actorEmail: String,
  action: { type: String, required: true, index: true },
  resourceType: { type: String, required: true },
  resourceId: { type: String, index: true },
  reason: String,
  changes: Schema.Types.Mixed,
  ipAddress: String,
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ createdAt: -1 });

module.exports = model('AuditLog', schema);
