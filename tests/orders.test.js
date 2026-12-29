const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { m, start, stop, client, store, address, webhook, randomUUID } = require('./helpers');
const { expireUnpaidOrders } = require('../services/order.service');

before(start);
after(stop);

const startPayment = async (c, order) => (await c.post('/payments/initiate', { orderId: order._id })).body.data.payment;
const event = (p, type = 'payment.success', extra = {}) => ({ eventId: randomUUID(), type, providerReference: p.providerReference, amount: p.amount, currency: p.currency, ...extra });
const window = { startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 86400000) };

test('cart checks stock and shows current totals; wishlist moves to cart', async () => {
  const s = await store({ price: 100, stock: 3 });
  const c = await client();
  assert.equal((await c.post('/cart/items', { product: s.product._id, quantity: 4 })).status, 409);
  assert.equal((await c.post('/cart/items', { product: s.product._id, quantity: 0 })).status, 400);
  const w = (await c.post('/wishlist/items', { product: s.product._id })).body.data;
  const moved = await c.post(`/wishlist/items/${w[0].itemId}/move-to-cart`, { quantity: 2 });
  assert.equal(moved.body.data.totals.grandTotal, 200);
  assert.equal((await c.get('/wishlist')).body.data.length, 0);
  await s.admin.patch(`/products/${s.product._id}`, { price: 120 });
  const cart = (await c.get('/cart')).body.data;
  assert.equal(cart.totals.grandTotal, 240);
  assert.equal(cart.items[0].issues[0].code, 'PRICE_CHANGED');
  assert.equal(cart.canCheckout, true);
  const merged = (await c.post('/cart/merge', { items: [{ product: s.product._id, quantity: 1 }, { product: s.product._id, quantity: 9 }] })).body.data;
  assert.equal(merged.items[0].quantity, 3);
  assert.equal(merged.skipped.length, 1);
});

test('the same order submitted many times is created once', async () => {
  const s = await store();
  const c = await client();
  await c.post('/cart/items', { product: s.product._id, quantity: 2 });
  const body = { address, shippingMethodId: s.method._id, paymentMethod: 'cod' };
  const key = randomUUID();
  await Promise.all(Array.from({ length: 8 }, (_, i) => c.post('/orders', body, { 'Idempotency-Key': i < 5 ? key : randomUUID() })));
  assert.equal(await m.Order.countDocuments({ user: c.user._id }), 1);
  assert.equal((await s.inventory()).reserved, 2);
  assert.equal((await c.post('/orders', body)).body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

test('concurrent customers cannot oversell', async () => {
  const s = await store({ stock: 3 });
  const buyers = await Promise.all(Array.from({ length: 8 }, () => client()));
  const results = await Promise.all(buyers.map((b) => s.buy(b).catch(() => ({ status: 409 }))));
  assert.equal(results.filter((r) => r.status === 201).length, 3);
  const inv = await s.inventory();
  assert.equal(inv.reserved, 3);
  assert.equal(inv.onHand, 3);
});

test('delivery area, changed total and other customers\' orders are refused', async () => {
  const s = await store();
  const [c, other] = await Promise.all([client(), client()]);
  const far = { address: { ...address, postalCode: '990001' } };
  assert.equal((await s.buy(c, far)).body.error.code, 'DELIVERY_UNAVAILABLE');
  assert.equal((await c.post('/orders', { address, shippingMethodId: s.method._id, paymentMethod: 'cod', expectedTotal: 1 }, { 'Idempotency-Key': randomUUID() })).body.error.code, 'TOTAL_CHANGED');
  const check = (await c.post('/checkout/validate', { address, shippingMethodId: s.method._id })).body.data;
  assert.equal(check.canCheckout, true);
  assert.equal(check.onlineAvailable, true);
  const order = (await c.post('/orders', { address, shippingMethodId: s.method._id, paymentMethod: 'cod', expectedTotal: check.totals.grandTotal }, { 'Idempotency-Key': randomUUID() })).body.data;
  assert.equal(order.totals.grandTotal, 140);
  assert.equal((await other.get(`/orders/${order._id}`)).status, 404);
  assert.equal((await other.post(`/orders/${order._id}/cancel`, { reason: 'nope' })).status, 404);
  assert.equal((await other.post('/payments/initiate', { orderId: order._id })).status, 404);
  assert.equal((await c.patch(`/orders/${order._id}/status`, { status: 'confirmed' })).status, 403);
  assert.equal((await other.get('/orders')).body.data.length, 0);
});

test('coupon and promotion maths, limits and release on cancellation', async () => {
  const s = await store({ price: 99.99, stock: 20, taxRate: 18 });
  const make = (code, extra) => s.ok(s.admin.post('/admin/coupons', { code, discountType: 'percentage', discountValue: 10, ...window, ...extra }));
  assert.equal((await s.admin.post('/admin/coupons', { code: 'BAD', discountType: 'percentage', discountValue: 101, ...window })).status, 400);
  await s.ok(s.admin.post('/admin/promotions', { name: 'Sale', discountType: 'fixed', discountValue: 9.99, products: [s.product._id], ...window }));
  const coupon = await make('SAVE10', { usageLimit: 1 });
  assert.equal((await s.admin.patch(`/admin/coupons/${coupon._id}`, { startsAt: new Date(Date.now() + 5 * 86400000) })).status, 400);
  const [a, b] = await Promise.all([client(), client()]);
  for (const c of [a, b]) {
    await c.post('/cart/items', { product: s.product._id, quantity: 3 });
    const cart = (await c.post('/cart/coupon', { code: 'save10' })).body.data;
    assert.deepEqual([cart.totals.subtotal, cart.totals.promotionDiscount, cart.totals.couponDiscount, cart.totals.grandTotal], [299.97, 29.97, 27, 243]);
    assert.equal(cart.totals.tax, 37.07);
  }
  const place = (c) => c.post('/orders', { address, shippingMethodId: s.method._id, paymentMethod: 'cod' }, { 'Idempotency-Key': randomUUID() });
  const results = await Promise.all([place(a), place(b)]);
  assert.deepEqual(results.map((r) => r.status).sort().slice(0, 1), [201]);
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal((await s.inventory()).reserved, 3);
  const i = results.findIndex((r) => r.status === 201);
  const winner = [a, b][i];
  assert.equal((await winner.post(`/orders/${results[i].body.data._id}/cancel`, { reason: 'Changed my mind' })).status, 200);
  assert.equal((await m.Coupon.findById(coupon._id)).usedCount, 0);
  assert.equal((await s.inventory()).reserved, 0);
  assert.equal((await place([a, b][1 - i])).status, 201);
});

test('online payment: signature, amount, duplicates, confirmation', async () => {
  const s = await store();
  const c = await client();
  const order = (await s.buy(c, { paymentMethod: 'online' })).body.data;
  assert.equal((await s.admin.patch(`/orders/${order._id}/status`, { status: 'confirmed' })).body.error.code, 'PAYMENT_PENDING');
  const p = await startPayment(c, order);
  assert.equal((await startPayment(c, order))._id, p._id);
  const paid = async () => (await m.Order.findById(order._id)).paymentStatus;

  assert.equal((await webhook(event(p), 'bad')).status, 401);
  await webhook(event(p, 'payment.success', { amount: 1 }));
  assert.equal(await paid(), 'pending');
  await webhook(event(p, 'payment.failed'));
  assert.equal(await paid(), 'failed');
  const p2 = await startPayment(c, order);
  assert.notEqual(p2._id, p._id);
  const ok = event(p2);
  const dup = await Promise.all([webhook(ok), webhook(ok), webhook(ok)]);
  assert.ok(dup.every((r) => r.status === 200));
  assert.equal((await webhook(ok)).body.duplicate, true);
  assert.equal(await paid(), 'paid');
  assert.equal(await m.Refund.countDocuments({ order: order._id }), 0);
  // The first attempt also being captured must be refunded, once.
  await webhook(event(p));
  await webhook(event(p));
  assert.equal(await m.Refund.countDocuments({ order: order._id }), 1);
  assert.equal((await s.admin.patch(`/orders/${order._id}/status`, { status: 'confirmed' })).status, 200);
});

test('unpaid orders expire and a late payment is refunded', async () => {
  const s = await store();
  const c = await client();
  const order = (await s.buy(c, { paymentMethod: 'online' })).body.data;
  const p = await startPayment(c, order);
  await m.Order.updateOne({ _id: order._id }, { reservationExpiresAt: new Date(0) });
  await expireUnpaidOrders();
  assert.equal((await m.Order.findById(order._id)).status, 'cancelled');
  assert.equal((await s.inventory()).reserved, 0);
  await webhook(event(p));
  const refund = await m.Refund.findOne({ order: order._id });
  assert.equal(refund.amount, 140);
  const finance = await client('finance_staff');
  assert.equal((await finance.patch(`/refunds/${refund._id}/decision`, { decision: 'approve' })).body.data.status, 'success');
  assert.equal((await finance.patch(`/refunds/${refund._id}/decision`, { decision: 'approve' })).status, 409);
  assert.equal((await finance.post('/refunds', { paymentId: p._id, amount: 1, reason: 'extra' })).status, 409);
});

test('fulfilment, COD settlement, partial return, refund, review and reports', async () => {
  const s = await store({ price: 100, stock: 10 });
  const [c, stranger] = await Promise.all([client(), client()]);
  assert.equal((await c.post(`/products/${s.product._id}/reviews`, { rating: 5 })).status, 403);
  const order = (await s.buy(c, { quantity: 3 })).body.data;
  await s.deliver(order);
  let inv = await s.inventory();
  assert.deepEqual([inv.onHand, inv.reserved], [7, 0]);
  const view = (await c.get(`/orders/${order._id}`)).body.data;
  assert.deepEqual([view.status, view.paymentStatus, view.shipment.status], ['delivered', 'paid', 'delivered']);
  assert.equal((await c.post(`/orders/${order._id}/cancel`, { reason: 'too late' })).status, 409);

  const ask = (quantity, type = 'refund') => c.post('/returns', { orderId: order._id, type, items: [{ orderItem: view.items[0]._id, quantity, reason: 'damaged' }] });
  const both = await Promise.all([ask(2), ask(2)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const rr = both.find((r) => r.status === 201).body.data;
  assert.equal((await stranger.get(`/returns/${rr._id}`)).status, 404);
  assert.equal((await c.patch(`/returns/${rr._id}/decision`, { decision: 'approved' })).status, 403);
  assert.equal((await s.admin.patch(`/returns/${rr._id}/decision`, { decision: 'rejected' })).status, 400);
  await s.ok(s.admin.patch(`/returns/${rr._id}/decision`, { decision: 'approved' }));
  assert.equal((await s.inventory()).onHand, 7);
  await s.ok(s.admin.patch(`/returns/${rr._id}/received`, {}));
  const inspected = await s.ok(s.admin.patch(`/returns/${rr._id}/inspection`, { items: [{ itemId: rr.items[0]._id, acceptedQuantity: 2, restockQuantity: 1, condition: 'One damaged' }] }));
  assert.equal((await s.inventory()).onHand, 8);
  assert.equal((await s.admin.patch(`/refunds/${inspected.refund}/decision`, { decision: 'approve' })).body.error.code, 'REFERENCE_REQUIRED');
  await s.ok(s.admin.patch(`/refunds/${inspected.refund}/decision`, { decision: 'approve', reference: 'NEFT-1' }));
  const after = await m.Order.findById(order._id);
  assert.deepEqual([after.paymentStatus, after.status], ['partially_refunded', 'delivered']);
  assert.equal((await m.ReturnRequest.findById(rr._id)).status, 'refund_completed');

  // The last unit is replaced.
  const rep = (await ask(1, 'replacement')).body.data;
  await s.ok(s.admin.patch(`/returns/${rep._id}/decision`, { decision: 'approved' }));
  await s.ok(s.admin.patch(`/returns/${rep._id}/received`, {}));
  await s.ok(s.admin.patch(`/returns/${rep._id}/inspection`, { items: [{ itemId: rep.items[0]._id, acceptedQuantity: 1, restockQuantity: 0, condition: 'Broken' }] }));
  await s.ok(s.admin.patch(`/returns/${rep._id}/replacement`, { courier: 'X', trackingNumber: 'R1' }));
  inv = await s.inventory();
  assert.deepEqual([inv.onHand, inv.reserved], [7, 0]);
  const moves = await m.StockMovement.find({ product: s.product._id, type: { $in: ['receipt', 'sale', 'return'] } });
  assert.equal(moves.reduce((t, x) => t + x.quantity, 0), inv.onHand);

  const review = await s.ok(c.post(`/products/${s.product._id}/reviews`, { rating: 4, comment: 'Good' }));
  assert.equal((await c.post(`/products/${s.product._id}/reviews`, { rating: 1 })).status, 409);
  assert.equal((await c.get(`/products/${s.product._id}/reviews`)).body.data.length, 0);
  await s.ok(s.admin.patch(`/admin/reviews/${review._id}`, { status: 'approved' }));
  assert.equal((await m.Product.findById(s.product._id)).ratingAverage, 4);
  assert.deepEqual((await c.get(`/products/${s.product._id}/reviews`)).body.summary, { average: 4, count: 1, stars: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 0 } });

  const sales = (await s.admin.get(`/admin/reports/sales?product=${s.product._id}`)).body.data;
  assert.deepEqual([sales.summary.orders, sales.summary.units, sales.summary.revenue], [1, 3, 300]);
  for (const r of ['sales', 'orders', 'payments', 'returns', 'inventory']) {
    const csv = await s.admin.get(`/admin/reports/${r}?format=csv`);
    assert.equal(csv.status, 200, r);
    assert.match(csv.headers['content-type'], /csv/);
  }
  assert.equal((await s.admin.get('/admin/dashboard')).status, 200);
  const actions = await m.AuditLog.distinct('action');
  for (const a of ['order.status', 'refund.approve', 'stock.movement', 'shipment.status', 'report.export']) assert.ok(actions.includes(a), a);
});

test('failed delivery can be retried, and return to sender closes the order', async () => {
  const s = await store();
  const c = await client();
  const order = (await s.buy(c)).body.data;
  const sh = await s.ship(order);
  assert.equal((await s.admin.patch(`/orders/${order._id}/status`, { status: 'shipped' })).status, 400);
  const to = (status, note) => s.admin.patch(`/shipments/${sh._id}/status`, { status, note });
  assert.equal((await to('delivered')).status, 409);
  await s.ok(to('dispatched')); await s.ok(to('out_for_delivery'));
  assert.equal((await to('failed_delivery')).status, 400);
  await s.ok(to('failed_delivery', 'Nobody home')); await s.ok(to('out_for_delivery'));
  await s.ok(to('failed_delivery', 'Refused')); await s.ok(to('returned_to_sender', 'Refused'));
  const after = await m.Order.findById(order._id);
  assert.deepEqual([after.status, after.paymentStatus], ['returned', 'pending']);
  assert.equal((await m.Payment.findOne({ order: order._id })).status, 'failed');
});

test('stock cannot go below reservations; support notes stay internal', async () => {
  const s = await store({ stock: 5 });
  const [c, agent] = await Promise.all([client(), client('customer_support')]);
  await s.buy(c, { quantity: 4 });
  const move = (type, quantity) => s.admin.post('/stock-movements', { product: s.product._id, type, quantity, reason: 'count' });
  assert.equal((await move('adjustment', -2)).status, 409);
  assert.equal((await move('damage', 1)).status, 201);
  assert.ok((await s.admin.get('/inventory?lowStock=true')).body.data.length >= 1);

  const t = (await c.post('/support/tickets', { subject: 'Help', message: 'Where is it?' })).body.data;
  await agent.patch(`/support/tickets/${t._id}`, { assignedTo: String(agent.user._id) });
  await agent.post(`/support/tickets/${t._id}/messages`, { message: 'secret note', isInternal: true });
  await agent.post(`/support/tickets/${t._id}/messages`, { message: 'On its way' });
  const seen = (await c.get(`/support/tickets/${t._id}`)).body.data;
  assert.equal(seen.status, 'assigned');
  assert.deepEqual(seen.messages.map((x) => x.body), ['Where is it?', 'On its way']);
  assert.equal((await (await client()).get(`/support/tickets/${t._id}`)).status, 404);
});
