const router = require('../utils/createRouter')();
const { authenticate, allow } = require('../middleware/auth');
const validate = require('../middleware/validate');
const v = require('../validators/seller.validator');
const { search } = require('../validators/catalogue.validator');
const c = require('../controllers/seller.controller');

const selling = [authenticate, allow('products.own')];

router.get('/shops/:id', c.getShop);
router.get('/seller/shop', authenticate, c.getMyShop);
router.post('/seller/shop', authenticate, validate({ body: v.shop }), c.applyToSell);
router.patch('/seller/shop', selling, validate({ body: v.shopPatch }), c.updateMyShop);
router.get('/seller/summary', selling, c.getMySummary);
router.get('/seller/products', selling, validate({ query: search }), c.listMyProducts);
router.get('/seller/orders', authenticate, allow('sales.own'), validate({ query: v.saleList }), c.listMySales);
router.get('/admin/sellers', authenticate, allow('sellers.manage'), validate({ query: v.sellerList }), c.listSellers);
router.patch('/admin/sellers/:id/decision', authenticate, allow('sellers.manage'), validate({ body: v.decision }), c.decideSeller);

module.exports = router;
