const router = require('../utils/createRouter')();
const { authenticate, optionalAuth, allow } = require('../middleware/auth');
const validate = require('../middleware/validate');
const v = require('../validators/operations.validator');
const inventory = require('../controllers/inventory.controller');
const shipping = require('../controllers/shipping.controller');
const returns = require('../controllers/return.controller');

// Sellers pass too; the controller limits them to their own products.
const stock = [authenticate, allow('inventory.manage', 'products.own')];
const dispatch = [authenticate, allow('shipments.manage')];
const deliver = [authenticate, allow('deliveries.own')];

router.get('/inventory', stock, validate({ query: v.inventoryList }), inventory.listInventory);
router.patch('/inventory/:id', stock, validate({ body: v.inventoryPatch }), inventory.updateInventorySettings);
router.get('/stock-movements', stock, validate({ query: v.movementList }), inventory.listStockMovements);
router.post('/stock-movements', stock, validate({ body: v.movement }), inventory.recordStockMovement);

router.get('/shipping/options', optionalAuth, validate({ query: v.shippingOptions }), shipping.getShippingOptions);
router.get('/shipments', dispatch, validate({ query: v.shipmentList }), shipping.listShipments);
router.post('/shipments', dispatch, validate({ body: v.shipment }), shipping.createShipment);
router.patch('/shipments/:id', dispatch, validate({ body: v.shipmentPatch }), shipping.updateShipment);
router.patch('/shipments/:id/status', dispatch, validate({ body: v.shipmentStatus }), shipping.updateShipmentStatus);

router.get('/delivery-partners', dispatch, shipping.listDeliveryPartners);
router.patch('/shipments/:id/assign', dispatch, validate({ body: v.assign }), shipping.assignShipment);

router.get('/deliveries', deliver, validate({ query: v.deliveryList }), shipping.listMyDeliveries);
router.patch('/deliveries/:id/status', deliver, validate({ body: v.deliveryStatus }), shipping.updateMyDelivery);

router.post('/returns', authenticate, validate({ body: v.return }), returns.requestReturn);
router.get('/returns', authenticate, validate({ query: v.returnList }), returns.listReturns);
router.get('/returns/:id', authenticate, returns.getReturn);
router.post('/returns/:id/information', authenticate, validate({ body: v.returnInfo }), returns.sendReturnInformation);
router.patch('/returns/:id/decision', authenticate, allow('returns.decide'), validate({ body: v.returnDecision }), returns.decideReturn);
router.patch('/returns/:id/received', authenticate, allow('returns.receive'), validate({ body: v.note }), returns.markReturnReceived);
router.patch('/returns/:id/inspection', authenticate, allow('returns.inspect'), validate({ body: v.inspect }), returns.inspectReturn);
router.patch('/returns/:id/replacement', authenticate, allow('returns.replace'), validate({ body: v.replacement }), returns.completeReplacement);

module.exports = router;
