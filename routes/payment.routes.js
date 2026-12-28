const env = require('../config/env');
const router = require('../utils/createRouter')();
const { authenticate, allow } = require('../middleware/auth');
const validate = require('../middleware/validate');
const v = require('../validators/operations.validator');
const c = require('../controllers/payment.controller');

const finance = [authenticate, allow('payments.manage')];

router.post('/payments/initiate', authenticate, validate({ body: v.initiate }), c.initiatePayment);
router.post('/payments/webhook', c.receivePaymentWebhook);
if (!env.isProd) router.post('/payments/:id/simulate', authenticate, validate({ body: v.simulate }), c.simulatePayment);
router.get('/payments', authenticate, validate({ query: v.paymentList }), c.listPayments);
router.get('/payments/:id', authenticate, c.getPayment);
router.post('/refunds', finance, validate({ body: v.refund }), c.createRefund);
router.get('/refunds', finance, validate({ query: v.refundList }), c.listRefunds);
router.patch('/refunds/:id/decision', finance, validate({ body: v.refundDecision }), c.decideRefund);

module.exports = router;
