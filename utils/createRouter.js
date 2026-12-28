const express = require('express');
const ApiError = require('../utils/ApiError');

/** Router that rejects malformed ObjectIds in :id-style parameters before any query runs. */
module.exports = function createRouter() {
  const router = express.Router();
  for (const name of ['id', 'variantId', 'itemId']) {
    router.param(name, (req, res, next, value) =>
      next(/^[a-f\d]{24}$/i.test(value) ? undefined : ApiError.badRequest(`Invalid ${name}`, 'INVALID_ID')));
  }
  return router;
};
