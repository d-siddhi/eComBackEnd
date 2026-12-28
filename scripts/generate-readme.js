/** Rewrites the endpoint list in README.md from the real routes and validators. */
const fs = require('fs');
const path = require('path');
const { z } = require('zod');
process.env.NODE_ENV = 'development';
const mounts = require('../routes');

const ROLE = Object.fromEntries(Object.entries(require('../config/rbac').ROLE_INFO).map(([role, { label }]) => [role, label]));
const GROUPS = [
  ['Authentication', /^\/api\/auth/], ['Account, notifications and uploads', /^\/api\/(users|addresses|notifications|uploads)/],
  ['Support and reviews', /support|reviews/], ['Administration and reports', /^\/api\/admin/],
  ['Catalogue and search', /^\/api\/(home|promotions|categories|brands|products|seller|shops)/], ['Cart and wishlist', /^\/api\/(cart|coupons|wishlist|stock-alerts)/],
  ['Checkout and orders', /^\/api\/(checkout|orders)/], ['Payments and refunds', /^\/api\/(payments|refunds)/], ['Inventory, shipping and returns', /./],
];
const words = (n) => { const s = n.replace(/([A-Z]+)/g, ' $1').toLowerCase().trim(); return s[0].toUpperCase() + s.slice(1); };

function fields(schema, isQuery) {
  if (!schema) return [];
  const j = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  return Object.keys(j.properties || {}).filter((k) => !isQuery || !['page', 'limit'].includes(k)).map((k) => `\`${k}\`${j.required?.includes(k) ? '*' : ''}`);
}

const out = GROUPS.map(([title]) => ({ title, rows: [] }));
let count = 0;
for (const [base, router] of mounts) {
  let inherited = false;
  for (const layer of router.stack) {
    if (!layer.route) { if (layer.handle.name === 'authenticate') inherited = true; continue; }
    const hs = layer.route.stack.map((s) => s.handle);
    const roles = hs.find((h) => h.roles)?.roles;
    const access = roles ? roles.map((r) => ROLE[r]).join(', ') : inherited || hs.some((h) => h.name === 'authenticate') ? 'Signed in' : 'Public';
    const { body, query } = Object.assign({}, ...hs.map((h) => h.schemas).filter(Boolean).map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v))));
    const sent = [...fields(body), ...fields(query, true).map((f) => `?${f}`)].join(', ');
    for (const method of Object.keys(layer.route.methods)) {
      const url = base + layer.route.path;
      out[GROUPS.findIndex(([, re]) => re.test(url))].rows.push(`| ${method.toUpperCase()} | \`${url}\` | ${words(hs.at(-1).name)} | ${access} | ${sent} |`);
      count += 1;
    }
  }
}
const text = out.map((g) => `### ${g.title}\n\n| Method | Path | Purpose | Access | Fields |\n|---|---|---|---|---|\n${g.rows.join('\n')}`).join('\n\n');
const file = path.join(__dirname, '..', 'README.md');
const readme = fs.readFileSync(file, 'utf8');
const marked = /(<!-- endpoints:start -->)[\s\S]*(<!-- endpoints:end -->)/;
if (!marked.test(readme)) throw new Error('README.md is missing its endpoint markers');
fs.writeFileSync(file, readme.replace(marked, (_, a, b) => `${a}\n\n${text}\n\n${b}`));
console.log(`README.md: ${count} endpoints`);
