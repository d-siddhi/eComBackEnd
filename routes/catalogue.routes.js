const router = require('../utils/createRouter')();
const { authenticate, optionalAuth, allow } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { Brand } = require('../models');
const v = require('../validators/catalogue.validator');
const { plainList } = require('../validators/operations.validator');
const c = require('../controllers/catalogue.controller');
const brands = require('../controllers/crud')(Brand, { withSlug: true });

const manage = [authenticate, allow('catalogue.manage')];
// Sellers pass too; the controller limits them to their own products.
const products = [authenticate, allow('products.manage', 'products.own')];

router.get('/home', c.getHomePage);
router.get('/promotions', c.listCurrentPromotions);
router.get('/categories', optionalAuth, c.listCategories);
router.post('/categories', manage, validate({ body: v.category }), c.createCategory);
router.patch('/categories/:id', manage, validate({ body: v.categoryPatch }), c.updateCategory);
router.get('/brands', validate({ query: plainList }), brands.list);
router.post('/brands', manage, validate({ body: v.brand }), brands.create);
router.patch('/brands/:id', manage, validate({ body: v.brandPatch }), brands.update);
router.get('/products', optionalAuth, validate({ query: v.search }), c.listProducts);
router.get('/products/search', optionalAuth, validate({ query: v.search }), c.listProducts);
router.get('/products/:idOrSlug', optionalAuth, c.getProduct);
router.post('/products', products, validate({ body: v.product }), c.createProduct);
router.patch('/products/:id', products, validate({ body: v.productPatch }), c.updateProduct);
router.delete('/products/:id', products, c.deactivateProduct);
router.post('/products/:id/variants', products, validate({ body: v.variant }), c.createVariant);
router.patch('/products/:id/variants/:variantId', products, validate({ body: v.variantPatch }), c.updateVariant);

module.exports = router;
