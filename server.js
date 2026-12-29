const fs = require('fs');
const mongoose = require('mongoose');
const env = require('./config/env');
const { connectDb } = require('./config/db');
const app = require('./app');
const { expireUnpaidOrders } = require('./services/order.service');

async function start() {
  fs.mkdirSync(env.uploadDir, { recursive: true }); // A new disk starts empty.
  await connectDb(env.mongoUri);
  const server = app.listen(env.port, '0.0.0.0', (err) => {
    if (err) { console.error(`Could not start: ${err.message}`); process.exit(1); }
    console.log(`API ready at http://localhost:${env.port}/api (${env.nodeEnv})`);
  });

  const timer = setInterval(() => expireUnpaidOrders().catch((err) => console.error('Expiry job failed:', err)), 60000);
  const stop = () => {
    clearInterval(timer);
    server.close(async () => { await mongoose.disconnect(); process.exit(0); });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) {
  start().catch((err) => {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { start };
