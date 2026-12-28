const router = require('../utils/createRouter')();
const { authenticate } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimit');
const validate = require('../middleware/validate');
const v = require('../validators/auth.validator');
const c = require('../controllers/auth.controller');

router.post('/register', authLimiter, validate({ body: v.register }), c.register);
router.post('/login', authLimiter, validate({ body: v.login }), c.login);
router.post('/refresh', c.refresh);
router.post('/logout', authenticate, c.logout);
router.post('/logout-all', authenticate, c.logoutAllDevices);
router.post('/verify-email', authLimiter, validate({ body: v.tokenOnly }), c.verifyEmail);
router.post('/resend-verification', authLimiter, authenticate, c.resendVerification);
router.post('/forgot-password', authLimiter, validate({ body: v.emailOnly }), c.forgotPassword);
router.post('/reset-password', authLimiter, validate({ body: v.resetPassword }), c.resetPassword);
router.post('/change-password', authLimiter, authenticate, validate({ body: v.changePassword }), c.changePassword);

module.exports = router;
