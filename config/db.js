const mongoose = require('mongoose');

/** Explains the usual connection problems. Never includes the URI, because it holds the password. */
function explain(err) {
  const text = `${err.name} ${err.message}`;
  if (/alert (internal error|number 80)|IP that isn't whitelisted/i.test(text)) {
    return 'MongoDB Atlas refused the connection. Add this computer\'s IP address in Atlas under Security > Network Access.';
  }
  if (/auth/i.test(text)) return 'MongoDB rejected the username or password in MONGODB_URI.';
  if (/ENOTFOUND|querySrv/i.test(text)) return 'The MongoDB address was not found. Check MONGODB_URI, your internet connection and DNS.';
  if (/ECONNREFUSED/i.test(text)) return 'MongoDB is not running at MONGODB_URI. Start it, or use "npm run dev:memory".';
  return `MongoDB connection failed (${err.name}). Check MONGODB_URI.`;
}

async function connectDb(uri) {
  mongoose.set('strictQuery', true);
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  } catch (err) {
    throw new Error(explain(err));
  }
  // Unique indexes enforce idempotency and stock rules, so wait for them before serving traffic.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

module.exports = { connectDb };
