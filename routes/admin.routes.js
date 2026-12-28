const router = require('../utils/createRouter')();
const { authenticate, allow } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { Banner, Coupon, Promotion, DeliveryZone, ShippingMethod } = require('../models');
const crud = require('../controllers/crud');
const v = require('../validators/operations.validator');
const users = require('../validators/auth.validator');
const catalogue = require('../validators/catalogue.validator');
const c = require('../controllers/admin.controller');
const reports = require('../controllers/report.controller');

router.use(authenticate);

router.get('/roles', allow('users.manage'), c.listRoles);
router.get('/users', allow('users.manage'), validate({ query: users.listUsers }), c.listUsers);
router.post('/users', allow('users.manage'), validate({ body: users.createStaff }), c.createStaffAccount);
router.patch('/users/:id', allow('users.manage'), validate({ body: users.updateUser }), c.updateUser);
router.get('/settings', allow('settings.manage'), c.getSettings);
router.patch('/settings', allow('settings.manage'), validate({ body: v.settings }), c.updateSettings);
router.get('/audit-logs', allow('audit.view'), validate({ query: v.auditList }), c.listAuditLogs);

function manage(path, Model, create, update, permission) {
  const h = crud(Model);
  router.get(path, allow(permission), validate({ query: v.plainList }), h.list);
  router.post(path, allow(permission), validate({ body: create }), h.create);
  router.patch(`${path}/:id`, allow(permission), validate({ body: update }), h.update);
}
manage('/banners', Banner, catalogue.banner, catalogue.bannerPatch, 'marketing.manage');
manage('/coupons', Coupon, v.coupon, v.couponPatch, 'marketing.manage');
manage('/promotions', Promotion, v.promotion, v.promotionPatch, 'marketing.manage');
manage('/delivery-zones', DeliveryZone, v.zone, v.zonePatch, 'delivery.manage');
manage('/shipping-methods', ShippingMethod, v.method, v.methodPatch, 'delivery.manage');

const report = validate({ query: v.report });
router.get('/dashboard', allow('dashboard.view'), reports.getDashboardSummary);
router.get('/reports/sales', allow('reports.sales'), report, reports.getSalesReport);
router.get('/reports/orders', allow('reports.orders'), report, reports.getOrderReport);
router.get('/reports/payments', allow('reports.payments'), report, reports.getPaymentReport);
router.get('/reports/returns', allow('reports.returns'), report, reports.getReturnReport);
router.get('/reports/inventory', allow('reports.inventory'), report, reports.getInventoryReport);

module.exports = router;
