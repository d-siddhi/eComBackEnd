const path = require('path');
require('dotenv').config({ quiet: true });

const e = process.env;
const env = {
  nodeEnv: e.NODE_ENV || 'development',
  port: Number(e.PORT) || 5000,
  mongoUri: e.MONGODB_URI || 'mongodb://127.0.0.1:27017/ecommerce',
  corsOrigins: (e.CORS_ORIGINS || 'http://localhost:4200').split(',').map((s) => s.trim()).filter(Boolean),
  frontendUrl: (e.FRONTEND_URL || 'http://localhost:4200').replace(/\/$/, ''),
  jwtSecret: e.JWT_SECRET,
  webhookSecret: e.PAYMENT_WEBHOOK_SECRET,
  accessMinutes: Number(e.ACCESS_TOKEN_MINUTES) || 15,
  refreshDays: Number(e.REFRESH_TOKEN_DAYS) || 7,
  cookieSameSite: e.COOKIE_SAMESITE || 'lax',
  trustProxy: Number(e.TRUST_PROXY) || 0,
  paymentProvider: e.PAYMENT_PROVIDER || 'none',
  smtp: { host: e.SMTP_HOST, port: Number(e.SMTP_PORT) || 587, user: e.SMTP_USER, pass: e.SMTP_PASS },
  // On a host that replaces its files on each deploy, point this at a permanent disk.
  uploadDir: path.resolve(e.UPLOAD_DIR || path.join(__dirname, '..', 'uploads')),
  mailFrom: e.MAIL_FROM || 'store@example.com',
};
env.isProd = env.nodeEnv === 'production';
env.isTest = env.nodeEnv === 'test';

for (const [name, value] of [['JWT_SECRET', env.jwtSecret], ['PAYMENT_WEBHOOK_SECRET', env.webhookSecret]]) {
  if (!value || value.length < 32) throw new Error(`${name} must be set to at least 32 characters (see .env.example)`);
}
if (!['mock', 'none'].includes(env.paymentProvider)) throw new Error(`Unknown PAYMENT_PROVIDER "${env.paymentProvider}"`);
if (env.isProd && env.paymentProvider === 'mock') throw new Error('PAYMENT_PROVIDER=mock is not allowed in production');

// Without these the API would start but point at localhost, which is hard to notice on a live site.
if (env.isProd) {
  const missing = ['MONGODB_URI', 'CORS_ORIGINS', 'FRONTEND_URL'].filter((name) => !e[name]);
  if (missing.length) throw new Error(`Set these variables in production: ${missing.join(', ')}`);
}

module.exports = env;
