/** Runs the API with sample data and a temporary database. Nothing is kept after it stops. */
const { MongoMemoryServer } = require('mongodb-memory-server');

(async () => {
  const mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri('ecommerce');
  const { connectDb } = require('../config/db');
  const { seed } = require('./seed');
  const { seedUsers } = require('./seed-users');
  await connectDb(process.env.MONGODB_URI);
  await seed();
  await seedUsers();
  await require('mongoose').disconnect();
  await require('../server').start();
  console.log('Temporary database in use: all data is lost when this stops.');
})().catch((err) => { console.error(err); process.exit(1); });
