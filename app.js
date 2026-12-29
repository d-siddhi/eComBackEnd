const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const { apiLimiter } = require('./middleware/rateLimit');
const { notFound, errorHandler } = require('./middleware/error');

const app = express();
app.set('trust proxy', env.trustProxy);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // Lets the frontend show /uploads images.
app.use(cors({ origin: env.corsOrigins, credentials: true, exposedHeaders: ['Content-Disposition'] }));
if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

// The webhook signature covers the exact bytes, so this must come before the JSON parser.
app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '200kb' }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/uploads', express.static(env.uploadDir, { index: false, maxAge: '7d' }));

app.get('/api/health', (req, res) => {
  const up = mongoose.connection.readyState === 1;
  res.status(up ? 200 : 503).json({ success: up, data: { database: up ? 'connected' : 'disconnected' } });
});
// Responses can be personal, and Vercel's CDN sits in front of the API: nothing there may be stored.
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
app.use('/api', apiLimiter);
for (const [base, router] of require('./routes')) app.use(base, router);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
