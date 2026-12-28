const { rateLimit } = require('express-rate-limit');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

const make = (minutes, limit) => rateLimit({
  windowMs: minutes * 60000,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: (req, res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.')),
});

module.exports = { apiLimiter: make(1, 300), authLimiter: make(15, 20) };
