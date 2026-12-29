/** Starts the real server with production settings, as the host does. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { MongoMemoryServer } = require('mongodb-memory-server');

const PORT = 5600 + (process.pid % 300);
const base = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-prod-'));
const settings = {
  NODE_ENV: 'production', PORT: String(PORT), UPLOAD_DIR: path.join(dir, 'uploads'), CORS_ORIGINS: 'https://shop.test', FRONTEND_URL: 'https://shop.test',
  JWT_SECRET: 'j'.repeat(48), PAYMENT_WEBHOOK_SECRET: 'w'.repeat(48), PAYMENT_PROVIDER: 'none', COOKIE_SAMESITE: 'lax', TRUST_PROXY: '1', SMTP_HOST: '',
};
let mongo;
let server;

const run = (extra = {}) => {
  const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, ...settings, ...extra } });
  child.output = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { child.output += d; });
  child.done = new Promise((resolve) => { child.on('exit', resolve); });
  return child;
};
async function up() {
  server = run({ MONGODB_URI: mongo.getUri('prod') });
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => { setTimeout(r, 200); });
  }
  throw new Error(`Server did not start:\n${server.output}`);
}
const down = () => { server.kill(); return server.done; };
const json = (body, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

before(async () => { mongo = await MongoMemoryServer.create(); await up(); });
after(async () => { if (server) await down(); await mongo?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('production: secure cookie, no caching, no simulator, uploads survive a restart', async () => {
  const res = await fetch(`${base}/api/auth/register`, json({ firstName: 'Asha', lastName: 'Rao', email: 'asha@test.dev', password: 'Password123' }));
  assert.equal(res.status, 201);
  assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const auth = { authorization: `Bearer ${(await res.json()).data.accessToken}` };

  assert.equal((await fetch(`${base}/api/payments/${'a'.repeat(24)}/simulate`, json({ outcome: 'success' }, auth))).status, 404);

  const form = new FormData();
  form.append('images', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]), 'a.png');
  const sent = await fetch(`${base}/api/uploads`, { method: 'POST', headers: auth, body: form });
  assert.equal(sent.status, 201);
  const url = base + (await sent.json()).data.urls[0];
  await down();
  await up();
  assert.equal((await fetch(url)).status, 200);
});

test('production refuses unsafe or missing settings', async () => {
  const cases = [[{ MONGODB_URI: '' }, /MONGODB_URI/], [{ FRONTEND_URL: '' }, /FRONTEND_URL/], [{ PAYMENT_PROVIDER: 'mock' }, /not allowed in production/], [{ JWT_SECRET: 'short' }, /JWT_SECRET/]];
  await Promise.all(cases.map(async ([extra, message]) => {
    const child = run({ MONGODB_URI: 'mongodb://127.0.0.1:1/none', ...extra });
    assert.notEqual(await child.done, 0);
    assert.match(child.output, message);
  }));
});
