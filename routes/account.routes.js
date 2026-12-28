const router = require('../utils/createRouter')();
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const upload = require('../middleware/upload');
const v = require('../validators/auth.validator');
const { plainList } = require('../validators/operations.validator');
const c = require('../controllers/user.controller');
const { uploadImages } = require('../controllers/upload.controller');

router.get('/users/me', authenticate, c.getMyProfile);
router.patch('/users/me', authenticate, validate({ body: v.profile }), c.updateMyProfile);
router.get('/users/me/dashboard', authenticate, c.getMyDashboard);
router.post('/users/me/recently-viewed', authenticate, validate({ body: v.viewed }), c.recordViewedProduct);
router.get('/users/me/addresses', authenticate, c.listMyAddresses);
router.post('/users/me/addresses', authenticate, validate({ body: v.address }), c.addMyAddress);
router.patch('/addresses/:id', authenticate, validate({ body: v.addressPatch }), c.updateMyAddress);
router.delete('/addresses/:id', authenticate, c.deleteMyAddress);
router.get('/notifications', authenticate, validate({ query: plainList }), c.listMyNotifications);
router.post('/notifications/read', authenticate, c.markMyNotificationsRead);
router.post('/uploads', authenticate, upload.array('images', 5), uploadImages);

module.exports = router;
