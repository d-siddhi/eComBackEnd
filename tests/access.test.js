const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, start, stop, client } = require('./helpers');
const { ROLES } = require('../config/rbac');

before(start);
after(stop);

// Endpoints that work without signing in. A new public endpoint must be added here on purpose.
const PUBLIC = [
  'POST /api/auth/register', 'POST /api/auth/login', 'POST /api/auth/refresh', 'POST /api/auth/verify-email',
  'POST /api/auth/forgot-password', 'POST /api/auth/reset-password', 'GET /api/home', 'GET /api/promotions', 'GET /api/categories',
  'GET /api/brands', 'GET /api/products', 'GET /api/products/search', 'GET /api/products/:idOrSlug', 'GET /api/products/:id/reviews',
  'GET /api/shipping/options', 'GET /api/shops/:id', 'POST /api/payments/webhook',
];
const endpoints = require('../routes').flatMap(([base, router]) => router.stack.filter((l) => l.route).flatMap((l) =>
  Object.keys(l.route.methods).map((method) => ({
    method, path: base + l.route.path, name: `${method.toUpperCase()} ${base}${l.route.path}`,
    roles: l.route.stack.map((s) => s.handle.roles).find(Boolean),
  }))));
const url = (e) => e.path.replace(/:\w+/g, 'a'.repeat(24));

test('every endpoint except the public list needs a valid token', async () => {
  assert.deepEqual(PUBLIC.filter((p) => !endpoints.some((e) => e.name === p)), []);
  const locked = endpoints.filter((e) => !PUBLIC.includes(e.name));
  for (const e of locked) {
    assert.equal((await request(app)[e.method](url(e))).status, 401, `${e.name} without token`);
    assert.equal((await request(app)[e.method](url(e)).set('Authorization', 'Bearer fake.token.here')).status, 401, `${e.name} with fake token`);
  }
  console.log(`${locked.length} protected, ${PUBLIC.length} public`);
});

test('every restricted endpoint refuses each role that lacks the permission', async () => {
  const staffOnly = endpoints.filter((e) => e.roles);
  // Everything under /admin must have a role rule.
  assert.deepEqual(endpoints.filter((e) => e.path.startsWith('/api/admin') && !e.roles).map((e) => e.name), []);
  let checks = 0;
  for (const role of Object.values(ROLES)) {
    const c = await client(role);
    for (const e of staffOnly) {
      const call = c[e.method === 'delete' ? 'del' : e.method];
      const { status } = await call(url(e).replace('/api', ''));
      if (e.roles.includes(role)) assert.notEqual(status, 403, `${role} should reach ${e.name}`);
      else assert.equal(status, 403, `${role} must not reach ${e.name}`);
      checks += 1;
    }
  }
  console.log(`${staffOnly.length} restricted endpoints, ${checks} role checks`);
});
