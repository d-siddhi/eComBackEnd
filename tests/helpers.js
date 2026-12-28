process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-test-jwt-secret-test';
process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-test-webhook-secret';
process.env.PAYMENT_PROVIDER = 'mock';

const { randomUUID } = require('crypto');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const { connectDb } = require('../config/db');
const m = require('../models');
const { hashPassword } = require('../services/auth.service');
const { sign } = require('../services/paymentProvider').byName('mock');

let mongo;
const start = async () => { mongo = await MongoMemoryServer.create(); await connectDb(mongo.getUri('test')); };
const stop = async () => { await mongoose.disconnect(); await mongo.stop(); };

let n = 0;
const PASSWORD = 'Password123';
/** Creates a user with the given roles and returns a small signed-in API client. */
async function client(...roles) {
  const email = `user${++n}@test.dev`;
  const user = await m.User.create({ firstName: 'Test', lastName: 'User', email, passwordHash: await hashPassword(PASSWORD), roles: roles.length ? roles : ['user'] });
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  const token = res.body.data.accessToken;
  const call = (method) => (url, body, headers = {}) => request(app)[method](`/api${url}`).set({ Authorization: `Bearer ${token}`, ...headers }).send(body);
  return { user, email, get: call('get'), post: call('post'), patch: call('patch'), del: call('delete') };
}

const address = { recipientName: 'Asha', phone: '+91 9876543210', line1: '1 MG Road', city: 'Pune', state: 'Maharashtra', postalCode: '411001', country: 'IN' };

/** Admin client plus a category, a stocked product and a delivery method. */
async function store({ price = 100, stock = 10, taxRate = 0 } = {}) {
  const admin = await client('admin');
  const ok = async (p) => { const r = await p; if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body.data; };
  const tag = ++n;
  const category = await ok(admin.post('/categories', { name: `Category ${tag}` }));
  const product = await ok(admin.post('/products', { name: `Product ${tag}`, sku: `SKU-${tag}`, category: category._id, price, taxRate, status: 'active' }));
  if (stock) await ok(admin.post('/stock-movements', { product: product._id, type: 'receipt', quantity: stock, reason: 'Opening stock' }));
  const zone = await ok(admin.post('/admin/delivery-zones', { name: `Zone ${tag}`, country: 'IN', postalCodePrefixes: ['41'] }));
  const method = await ok(admin.post('/admin/shipping-methods', { name: 'Standard', zones: [zone._id], baseCharge: 40 }));
  const buy = async (c, { quantity = 1, paymentMethod = 'cod', key = randomUUID(), ...extra } = {}) => {
    await ok(c.post('/cart/items', { product: product._id, quantity }));
    return c.post('/orders', { address, shippingMethodId: method._id, paymentMethod, ...extra }, { 'Idempotency-Key': key });
  };
  const inventory = () => m.Inventory.findOne({ product: product._id, variant: null });
  const ship = async (order) => {
    for (const status of ['confirmed', 'processing', 'packed']) await ok(admin.patch(`/orders/${order._id}/status`, { status }));
    return ok(admin.post('/shipments', { orderId: order._id, courier: 'Test Courier', trackingNumber: `T${tag}` }));
  };
  const deliver = async (order) => {
    const s = await ship(order);
    for (const status of ['dispatched', 'out_for_delivery', 'delivered']) await ok(admin.patch(`/shipments/${s._id}/status`, { status }));
  };
  return { admin, category, product, method, buy, inventory, ship, deliver, ok };
}

function webhook(event, signature) {
  const raw = JSON.stringify(event);
  return request(app).post('/api/payments/webhook').set({ 'content-type': 'application/json', 'x-webhook-signature': signature ?? sign(Buffer.from(raw)) }).send(raw);
}

module.exports = { app, request, m, start, stop, client, store, address, webhook, randomUUID, PASSWORD };
