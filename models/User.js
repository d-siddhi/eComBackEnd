const { Schema, model } = require('mongoose');
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });

const { ROLES } = require('../config/rbac');

const schema = new Schema({
  firstName: { type: String, required: true, trim: true, maxlength: 60 },
  lastName: { type: String, trim: true, maxlength: 60, default: '' },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, trim: true },
  passwordHash: { type: String, required: true, select: false },
  roles: { type: [{ type: String, enum: Object.values(ROLES) }], default: [ROLES.USER], index: true },
  accountStatus: { type: String, enum: ['active', 'suspended', 'deactivated'], default: 'active' },
  avatarUrl: String,
  customerGroup: { type: String, default: 'regular', trim: true },
  marketingOptIn: { type: Boolean, default: false },
  isEmailVerified: { type: Boolean, default: false },
  emailVerifiedAt: Date,
  emailVerificationHash: { type: String, select: false },
  emailVerificationExpiresAt: { type: Date, select: false },
  passwordResetHash: { type: String, select: false },
  passwordResetExpiresAt: { type: Date, select: false },
  passwordChangedAt: Date,
  lastLoginAt: Date,
  employeeId: { type: String, trim: true },
  department: { type: String, trim: true },
  createdBy: ref('User'),
  recentlyViewed: { type: [{ _id: false, product: ref('Product'), viewedAt: Date }], default: [] },
}, { timestamps: true });

module.exports = model('User', schema);
