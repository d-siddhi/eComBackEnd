const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const { TICKET_TRANSITIONS } = require('../config/constants');

const schema = new Schema({
  ticketNumber: { type: String, required: true, unique: true },
  user: ref('User', { required: true, index: true }),
  order: ref('Order'),
  category: { type: String, enum: ['order', 'payment', 'delivery', 'return', 'product', 'account', 'other'], default: 'other' },
  priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal' },
  subject: { type: String, required: true, trim: true, maxlength: 200 },
  messages: {
    type: [{ sender: ref('User'), senderType: { type: String, enum: ['customer', 'staff'] }, body: { type: String, required: true }, isInternal: { type: Boolean, default: false }, attachments: [String], sentAt: { type: Date, default: Date.now } }],
    default: [],
  },
  assignedTo: ref('User', { index: true }),
  status: { type: String, enum: Object.keys(TICKET_TRANSITIONS), default: 'open', index: true },
  resolvedAt: Date,
  closedAt: Date,
}, { timestamps: true, optimisticConcurrency: true });

module.exports = model('SupportTicket', schema);
