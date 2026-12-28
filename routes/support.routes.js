const router = require('../utils/createRouter')();
const { authenticate, allow } = require('../middleware/auth');
const validate = require('../middleware/validate');
const v = require('../validators/operations.validator');
const c = require('../controllers/support.controller');

const agent = [authenticate, allow('support.manage')];

router.post('/support/tickets', authenticate, validate({ body: v.ticket }), c.createTicket);
router.get('/support/tickets', authenticate, validate({ query: v.ticketList }), c.listTickets);
router.get('/support/tickets/:id', authenticate, c.getTicket);
router.post('/support/tickets/:id/messages', authenticate, validate({ body: v.ticketMessage }), c.replyToTicket);
router.patch('/support/tickets/:id', agent, validate({ body: v.ticketPatch }), c.updateTicket);

router.get('/products/:id/reviews', validate({ query: v.reviewList }), c.listProductReviews);
router.post('/products/:id/reviews', authenticate, validate({ body: v.review }), c.submitReview);
router.post('/reviews/:id/report', authenticate, c.reportReview);
router.get('/admin/reviews', agent, validate({ query: v.reviewQueue }), c.listReviewsForModeration);
router.patch('/admin/reviews/:id', agent, validate({ body: v.moderation }), c.moderateReview);

module.exports = router;
