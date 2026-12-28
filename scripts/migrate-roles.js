/**
 * Moves accounts from the old roles to config/rbac.js. Safe to run repeatedly.
 * "customer" becomes "user", plus "buyer" for anyone who has ordered. If there is no super admin yet,
 * the only administrator becomes one; with several, name the one to promote: npm run migrate:roles -- you@example.com
 */
const mongoose = require('mongoose');
const env = require('../config/env');
const { connectDb } = require('../config/db');
const { Order, User } = require('../models');

async function migrateRoles(promote) {
  const users = User.collection; // The driver, because the model no longer accepts "customer".
  const buyers = await Order.distinct('user');
  const old = { roles: 'customer' };
  await users.updateMany({ ...old, _id: { $in: buyers } }, { $addToSet: { roles: 'buyer' } });
  const { modifiedCount } = await users.updateMany(old, { $addToSet: { roles: 'user' } });
  await users.updateMany(old, { $pull: { roles: 'customer' } });
  console.log(`${modifiedCount} customer accounts moved to user`);

  if (await User.exists({ roles: 'super_admin' })) return console.log('A super admin already exists');
  const admins = await User.find({ roles: 'admin', ...(promote && { email: promote.toLowerCase() }) });
  if (admins.length !== 1) throw new Error(admins.length ? `Several administrators found. Name one: ${admins.map((a) => a.email).join(', ')}` : 'No matching administrator to promote');
  const [admin] = admins;
  admin.roles = ['super_admin', ...admin.roles.filter((r) => r !== 'admin')];
  await admin.save();
  return console.log(`${admin.email} is now the super admin`);
}

if (require.main === module) {
  connectDb(env.mongoUri).then(() => migrateRoles(process.argv[2])).then(() => mongoose.disconnect())
    .catch((err) => { console.error(`Migration failed: ${err.message}`); process.exit(1); });
}

module.exports = { migrateRoles };
