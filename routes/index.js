/** Every router with its mount path. app.js mounts these and scripts/generate-docs.js documents them. */
module.exports = [
  ['/api/auth', require('./auth.routes')],
  ['/api', require('./account.routes')],
  ['/api', require('./catalogue.routes')],
  ['/api', require('./shopping.routes')],
  ['/api', require('./payment.routes')],
  ['/api', require('./fulfilment.routes')],
  ['/api', require('./support.routes')],
  ['/api', require('./seller.routes')],
  ['/api/admin', require('./admin.routes')],
];
