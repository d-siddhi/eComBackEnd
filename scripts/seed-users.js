/** Adds one sample account per role for trying the store out. Existing accounts are never changed. */
const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../config/env');
const { connectDb } = require('../config/db');
const { Seller, User } = require('../models');
const { hashPassword } = require('../services/auth.service');

const ACCOUNTS = [
  { firstName: 'Sample', lastName: 'Admin', email: 'manager@example.com', roles: ['admin'] },
  { firstName: 'Sample', lastName: 'Seller', email: 'seller@example.com', roles: ['user', 'seller'] },
  { firstName: 'Sample', lastName: 'User', email: 'user@example.com', roles: ['user'] },
  { firstName: 'Sample', lastName: 'Buyer', email: 'buyer@example.com', roles: ['user', 'buyer'] },
  { firstName: 'Sample', lastName: 'Driver', email: 'delivery@example.com', roles: ['delivery'], phone: '+91 9000000001' },
];

async function seedUsers() {
  if (env.isProd) throw new Error('Sample accounts are not allowed in production');
  // Random, because the same well-known password on every copy would let anyone in.
  const password = `${crypto.randomBytes(9).toString('base64url')}7a`;
  const passwordHash = await hashPassword(password);
  const created = [];
  for (const account of ACCOUNTS) {
    if (await User.exists({ email: account.email })) { console.log(`${account.email} already exists`); continue; }
    const user = await User.create({ ...account, passwordHash, isEmailVerified: true, emailVerifiedAt: new Date() });
    if (account.roles.includes('seller')) await Seller.create({ user: user._id, shopName: 'Sample Shop', description: 'A shop for trying out selling.', phone: '+91 9000000002', city: 'Pune', status: 'approved', decidedAt: new Date() });
    created.push(user);
    console.log(`${user.roles.at(-1).padEnd(9)} ${user.email}`);
  }
  if (created.length) console.log(`Password for the new accounts: ${password}  (shown once)`);
}

if (require.main === module) {
  connectDb(env.mongoUri).then(seedUsers).then(() => mongoose.disconnect())
    .catch((err) => { console.error(`Could not add sample accounts: ${err.message}`); process.exit(1); });
}

module.exports = { seedUsers };
