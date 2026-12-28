const { z, id, text, optText, bool, url, phone, list, patch } = require('./common');
const { ROLES, CREATABLE_ROLES } = require('../config/rbac');

const email = z.string().trim().toLowerCase().pipe(z.email());
// bcrypt ignores everything after 72 bytes.
const password = z.string().min(8, 'Use at least 8 characters').refine((s) => Buffer.byteLength(s) <= 72, 'Password is too long')
  .refine((s) => /[a-z]/i.test(s) && /\d/.test(s), 'Use at least one letter and one number');
const token = z.string().length(64);
const person = { firstName: text(60), lastName: optText(60), phone: phone.optional() };
const staffFields = { employeeId: optText(40), department: optText(80) };

const address = z.strictObject({
  label: z.enum(['home', 'work', 'other']).optional(),
  recipientName: text(120), phone, alternatePhone: phone.optional(),
  line1: text(200), line2: optText(200), landmark: optText(120), city: text(80), state: text(80),
  postalCode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,12}$/, 'Must be a valid postal code'),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code, e.g. IN'),
  deliveryInstructions: optText(300), isDefault: bool.optional(),
});

module.exports = {
  address,
  addressPatch: patch(address),
  register: z.strictObject({ ...person, email, password, marketingOptIn: bool.optional() }),
  login: z.strictObject({ email, password: z.string().min(1).max(200) }),
  emailOnly: z.strictObject({ email }),
  tokenOnly: z.strictObject({ token }),
  resetPassword: z.strictObject({ token, password }),
  changePassword: z.strictObject({ currentPassword: z.string().min(1).max(200), newPassword: password }),
  profile: patch(z.strictObject({ ...person, avatarUrl: url, marketingOptIn: bool })),
  createStaff: z.strictObject({ ...person, email, password, roles: z.array(z.enum(CREATABLE_ROLES)).min(1), ...staffFields }),
  updateUser: patch(z.strictObject({
    roles: z.array(z.enum(Object.values(ROLES))).min(1), accountStatus: z.enum(['active', 'suspended', 'deactivated']),
    customerGroup: text(50), ...staffFields,
  })),
  listUsers: list({ role: z.enum(Object.values(ROLES)).optional(), accountStatus: z.string().optional(), q: optText(100) }),
  viewed: z.strictObject({ product: id }),
};
