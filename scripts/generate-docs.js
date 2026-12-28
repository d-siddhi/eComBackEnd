/** Builds docs/Backend_Additional_Details.pdf from the real models and routes. Needs Chrome or Edge. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
process.env.NODE_ENV = 'development';
const models = require('../models');
const mounts = require('../routes');
const constants = require('../config/constants');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const table = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const ul = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

// Collections: [purpose, fields already named or clearly implied by the requirements PDF]. Everything else is marked "added".
const C = {
  User: ['Customers and staff', 'firstName lastName email phone passwordHash roles accountStatus isEmailVerified recentlyViewed customerGroup'],
  Seller: ['A seller shop, from application to approval (added)', ''],
  Session: ['One signed-in device; allows logout and expiry', 'user expiresAt revokedAt'],
  Address: ['Delivery address book', 'user recipientName phone line1 line2 city postalCode country'],
  Category: ['Categories and subcategories', 'name parent slug status'],
  Brand: ['Product brands', 'name'],
  Product: ['Catalogue items', 'sku name description category brand images attributes keywords price status ratingAverage isFeatured'],
  ProductVariant: ['Size, colour or capacity options', 'product attributes sku price'],
  Banner: ['Home page banners', 'title imageUrl isActive'],
  Cart: ['One saved cart per customer', 'user items items.product items.variant items.quantity'],
  Wishlist: ['Saved products, private to the customer', 'user items items.product items.variant'],
  StockAlert: ['Who is waiting for a product to come back in stock (added)', ''],
  Order: ['Orders with item, price and address snapshots', 'orderNumber user items shippingAddress totals status statusHistory paymentStatus items.product items.variant items.name items.sku items.unitPrice items.quantity items.promotionDiscount items.couponDiscount items.lineTotal shippingAddress.recipientName shippingAddress.phone shippingAddress.line1 shippingAddress.line2 shippingAddress.city shippingAddress.postalCode shippingAddress.country totals.subtotal totals.promotionDiscount totals.couponDiscount totals.shippingCharge totals.tax totals.grandTotal statusHistory.status statusHistory.changedAt shippingMethod shippingMethod.id shippingMethod.name paymentMethod coupon coupon.code coupon.id'],
  Payment: ['Payment attempts for an order', 'order user method provider providerReference amount currency status refundedAmount'],
  PaymentEvent: ['Webhook log; stops duplicate processing', 'provider eventId type payment'],
  Refund: ['Refunds and their approval', 'payment order returnRequest amount currency status reason providerReference'],
  Inventory: ['Stock per product or variant', 'product variant onHand reserved lowStockThreshold'],
  StockMovement: ['Permanent history of every stock change', 'product variant type quantity reason actor'],
  Coupon: ['Codes entered by customers', 'code discountType discountValue startsAt endsAt products categories customerGroups isActive minOrderValue usageLimit'],
  Promotion: ['Automatic discounts, no code needed', 'name discountType discountValue startsAt endsAt products categories customerGroups isActive'],
  CouponRedemption: ['Coupon use per customer', 'coupon user orders'],
  DeliveryZone: ['Where the store delivers', 'name country'],
  ShippingMethod: ['Delivery options and charges', 'name zones baseCharge minDays maxDays'],
  Shipment: ['Dispatch and tracking', 'order courier trackingNumber status dispatchedAt deliveredAt events exceptionReason'],
  ReturnRequest: ['Returns and replacements', 'order user type items items.orderItem items.quantity items.reason description images status decisionNote refund'],
  SupportTicket: ['Customer enquiries', 'user order subject messages assignedTo status messages.body messages.sender'],
  ProductReview: ['Ratings and reviews', 'product user rating comment status moderatedBy'],
  Notification: ['In-app messages; also sent by email', 'user type title message'],
  Setting: ['Store rules the administrator can change (single record)', 'currency returnWindowDays'],
  AuditLog: ['Who changed what, and when', 'actor action resourceType resourceId reason changes'],
};
const NOTES = {
  'User.passwordHash': 'bcrypt hash, never returned', 'User.customerGroup': 'Used by coupon and promotion rules', 'User.recentlyViewed': 'Last 20 products',
  'Session.refreshTokenHash': 'Only a hash is stored', 'Session.previousTokenHash': 'Detects a stolen token being reused', 'Category.ancestors': 'All parents; makes subcategory filtering fast',
  'Product.compareAtPrice': 'MRP / struck-through price', 'Product.costPrice': 'Staff only', 'Product.taxRate': 'Percent', 'Product.hsnCode': 'Tax classification code (India)',
  'Product.hasVariants': 'Set automatically', 'Product.returnWindowDays': 'Overrides the store setting', 'Product.soldCount': 'Drives best sellers and popularity',
  'ProductVariant.price': 'Empty = product price', 'Cart.items.priceWhenAdded': 'Lets the cart report a price change', 'Order.idempotencyKey': 'Stops duplicate orders',
  'Order.items.returnableQuantity': 'Units not yet returned', 'Order.reservationExpiresAt': 'Unpaid online orders are cancelled after this', 'Payment.isOpen': 'One open attempt per order',
  'Payment.refundReserved': 'Stops refunds exceeding the payment', 'Inventory.onHand': 'Available = onHand - reserved', 'Coupon.perUserLimit': 'Uses per customer',
  'Coupon.combinableWithPromotions': 'If false, skips items already on promotion', 'DeliveryZone.postalCodePrefixes': 'Empty = every postal code', 'ShippingMethod.freeAbove': 'Free delivery from this value',
  'SupportTicket.messages.isInternal': 'Staff notes hidden from customers', 'ReturnRequest.items.restockedQuantity': 'Only these units go back to stock', 'Setting.pricesIncludeTax': 'If false, tax is added at checkout',
  'Setting.reservationMinutes': 'Time allowed to pay online', 'Setting.codMaxOrderValue': 'Cash on delivery limit',
};

function fieldRows(name) {
  const known = new Set(C[name][1].split(' '));
  const rows = [];
  let added = 0;
  const walk = (schema, prefix) => schema.eachPath((p, t) => {
    if (['_id', '__v', 'createdAt', 'updatedAt'].includes(p)) return;
    const full = prefix + p;
    const o = t.options;
    const inner = t.embeddedSchemaType || t.caster;
    const isList = t.instance === 'Array' || t.$isMongooseArray;
    const sub = t.schema;
    const r = o.ref || inner?.options?.ref;
    let type = sub ? 'Object' : r ? `Ref ${r}` : (isList ? inner?.instance : t.instance) || 'Mixed';
    if (isList) type += '[ ]';
    const rules = [];
    if (o.required) rules.push('required');
    if (o.unique) rules.push('unique');
    if (o.default !== undefined && o.default !== null && typeof o.default !== 'function' && !(Array.isArray(o.default) && !o.default.length)) rules.push(`default ${Array.isArray(o.default) ? o.default.join(', ') : o.default}`);
    const en = [o.enum, inner?.options?.enum].find((e) => Array.isArray(e) && e.length);
    if (en) rules.push(en.join(' | '));
    const isNew = !known.has(full);
    if (isNew) added += 1;
    rows.push([`<code>${esc(full)}</code>${isNew ? ' <b class="new">added</b>' : ''}`, esc(type), esc([NOTES[`${name}.${full}`], rules.join('; ')].filter(Boolean).join('. '))]);
    if (sub) walk(sub, `${full}.`);
  });
  walk(models[name].schema, '');
  return { rows, added };
}

const ROLE = Object.fromEntries(Object.entries(require('../config/rbac').ROLE_INFO).map(([role, { label }]) => [role, label]));
const words = (n) => { const s = n.replace(/([A-Z]+)/g, ' $1').toLowerCase().trim(); return s[0].toUpperCase() + s.slice(1); };
const endpoints = [];
for (const [base, router] of mounts) {
  let inherited = false;
  for (const layer of router.stack) {
    if (!layer.route) { if (layer.handle.name === 'authenticate') inherited = true; continue; }
    const hs = layer.route.stack.map((s) => s.handle);
    const roles = hs.find((h) => h.roles)?.roles;
    const access = roles ? roles.map((r) => ROLE[r]).join(', ') : inherited || hs.some((h) => h.name === 'authenticate') ? 'Signed in' : 'Public';
    for (const method of Object.keys(layer.route.methods)) endpoints.push({ method: method.toUpperCase(), path: base + layer.route.path, what: words(hs.at(-1).name), access });
  }
}
const GROUPS = [
  ['Authentication', /^\/api\/auth/], ['Account, notifications and uploads', /^\/api\/(users|addresses|notifications|uploads)/],
  ['Support and reviews', /support|reviews/], ['Administration and reports', /^\/api\/admin/],
  ['Catalogue and search', /^\/api\/(home|promotions|categories|brands|products)/], ['Cart and wishlist', /^\/api\/(cart|coupons|wishlist)/],
  ['Checkout and orders', /^\/api\/(checkout|orders)/], ['Payments and refunds', /^\/api\/(payments|refunds)/],
  ['Inventory, shipping and returns', /./],
];
const grouped = GROUPS.map(([g]) => [g, []]);
for (const e of endpoints) grouped[GROUPS.findIndex(([, re]) => re.test(e.path))][1].push(e);

const names = Object.keys(models);
const missing = names.filter((n) => !C[n]);
if (missing.length) throw new Error(`Describe these models in generate-docs.js: ${missing}`);
const fields = Object.fromEntries(names.map((n) => [n, fieldRows(n)]));
const totalAdded = names.reduce((s, n) => s + fields[n].added, 0);
for (const k of Object.keys(NOTES)) { const [n, ...f] = k.split('.'); if (!fields[n].rows.some((r) => r[0].includes(`<code>${f.join('.')}</code>`))) throw new Error(`Unknown field in NOTES: ${k}`); }

const modules = [
  ['1. Login and access', 'Registration, email verification, password reset, sessions, staff accounts, 13 roles with permissions', 'Marketing and Fulfilment roles; sign out on all devices; employee ID and department'],
  ['2. Home and dashboard', 'Home page data, banners, account overview, recently viewed', 'Banner scheduling and mobile image; in-app notifications'],
  ['3. Catalogue', 'Categories, brands, products, variants, images', 'MRP, cost price, tax rate, HSN code, weight, dimensions, warranty, SEO text'],
  ['4. Search', 'Keywords, filters, sorting, pagination', 'Attribute filter, in-stock filter, rating sort'],
  ['5. Cart', 'Items, totals, stock and price checks', 'Guest cart merge after sign-in; coupon saved in cart'],
  ['6. Wishlist', 'Save, remove, move to cart', 'Price when saved'],
  ['7. Checkout', 'Address, delivery options, charges, tax, duplicate protection', 'Expected-total check; gift message; delivery instructions'],
  ['8. Orders', 'Snapshots, all 9 statuses, history, cancellation', 'Estimated delivery date; automatic expiry of unpaid orders'],
  ['9. Payments', 'Cash on delivery, webhook verification, refunds', 'Late and double payments produce a refund request; gateway simulator'],
  ['10. Inventory', 'On hand, reserved, movements, low stock', 'Warehouse location, supplier, unit cost'],
  ['11. Promotions', 'Coupons and automatic promotions with limits', 'Maximum discount, per-customer limit, stacking switch'],
  ['12. Shipping', 'Zones, methods, shipments, exceptions', 'Per-kg charge, free-delivery value, delivery attempts, tracking URL'],
  ['13. Returns', 'Request, review, inspection, refund or replacement', 'Accepted and restocked quantity recorded separately'],
  ['14. Support and reviews', 'Tickets, assignment, moderated reviews', 'Priority, internal notes, review reporting'],
  ['15. Administration', 'Staff, settings, reports, CSV export, audit log', 'Dashboard summary; business rules editable without code changes'],
];
const flow = (t) => Object.entries(t).filter(([, to]) => to.length).map(([a, to]) => [`<code>${a}</code>`, to.map((x) => `<code>${x}</code>`).join(', ')]);

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>E-Commerce Backend: Additional Details</title><style>
@page{size:A4;margin:16mm 14mm 16mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt Arial;color:#5b6570}@bottom-left{content:"E-Commerce Backend: Additional Details";font:8pt Arial;color:#5b6570}}
body{font:9.5pt/1.45 Arial,Helvetica,sans-serif;color:#1c2127;margin:0}h1{font-size:23pt;line-height:1.15;color:#17324d;margin:0 0 4pt}h2{font-size:15pt;color:#17324d;margin:20pt 0 6pt;break-after:avoid}
h3{font-size:11pt;color:#24597f;margin:13pt 0 4pt;break-after:avoid}p{margin:0 0 7pt}ul,ol{margin:0 0 8pt;padding-left:15pt}li{margin-bottom:2.5pt}
table{width:100%;border-collapse:collapse;margin:0 0 9pt;font-size:8.3pt;line-height:1.35}thead{display:table-header-group}tr{break-inside:avoid}th{background:#17324d;color:#fff;text-align:left;padding:4pt 6pt}td{border-bottom:.6pt solid #cdd6de;padding:3.2pt 6pt;vertical-align:top;overflow-wrap:anywhere}
code{font:8pt Consolas,monospace}pre{background:#f1f4f7;padding:7pt 9pt;font:8pt/1.45 Consolas,monospace;white-space:pre-wrap;margin:0 0 9pt;break-inside:avoid}.new{color:#0b6b3a;font-size:7.4pt}.lead{font-size:10.5pt;color:#46515c;margin-bottom:12pt}
.f td:nth-child(1){width:36%}.f td:nth-child(2){width:18%}.e td:nth-child(1){width:9%}.e td:nth-child(2){width:41%}.e td:nth-child(3){width:26%}.two td:first-child{width:27%}.m td:nth-child(1){width:21%}</style></head><body>
<h1>E-Commerce Backend: Additional Details</h1>
<p class="lead">Companion to the 15-module requirements document. It describes the API that was built, the fields added to it, and the decisions still open.</p>
<p>The backend uses Node.js, Express, MongoDB and CORS. It has ${names.length} collections and ${endpoints.length} endpoints covering the backend side of all 15 modules. ${totalAdded} fields go beyond those named in, or directly implied by, the requirements.</p>
<p><b>Not production-ready yet:</b> a real payment gateway, an email account and the business decisions in section 8 are still needed.</p>

<h2>1. Running the project</h2>
<p>Needs Node.js 22 or later. In the <code>eComBackEnd</code> folder:</p>
${table(['Command', 'What it does'], [
    ['<code>npm run dev:memory</code>', 'Runs with sample data and a temporary database. No MongoDB installation needed. Data is lost when it stops.'],
    ['<code>npm run seed</code>', 'Creates the first administrator and sample data in your own MongoDB.'],
    ['<code>npm run dev</code>', 'Runs against your own MongoDB and restarts when code changes.'],
    ['<code>npm start</code>', 'Runs the API without automatic restarts, for deployment.'],
    ['<code>npm test</code>', 'Runs the automated tests on a temporary database.'],
    ['<code>npm run docs</code>', 'Rebuilds this PDF from the current models and routes.'],
  ], 'two')}
<p>Settings are in <code>.env</code>. For your own database, set <code>MONGODB_URI</code> to a local MongoDB or a MongoDB Atlas address. Never commit <code>.env</code>.</p>

<h2>2. What each module includes</h2>
${table(['Module', 'Built from the requirements', 'Added'], modules, 'm')}

<h2>3. Connecting the frontend</h2>
${ul([
    '<b>CORS:</b> list the frontend address in <code>CORS_ORIGINS</code>. Ports 4200, 3000 and 5173 on localhost are allowed by default.',
    '<b>Signing in:</b> login returns an <code>accessToken</code> valid for 15 minutes. Keep it in memory and send it as <code>Authorization: Bearer &lt;token&gt;</code>.',
    '<b>Staying signed in:</b> the refresh token is an HttpOnly cookie. On a 401, call <code>POST /api/auth/refresh</code>. Auth requests need <code>withCredentials: true</code> (Angular, axios) or <code>credentials: "include"</code> (fetch).',
    '<b>Placing an order:</b> send an <code>Idempotency-Key</code> header holding a new UUID, and reuse it when retrying the same order.',
    '<b>Guest cart:</b> keep it in the browser and send it to <code>POST /api/cart/merge</code> after sign-in.',
    '<b>Lists:</b> use <code>page</code> and <code>limit</code> (maximum 100).',
  ])}
<pre>Success  { "success": true, "data": { ... }, "pagination": { "page": 1, "limit": 20, "total": 57, "pages": 3 } }
Error    { "success": false, "error": { "code": "INSUFFICIENT_STOCK", "message": "Only 2 left in stock" } }

POST /api/orders          Idempotency-Key: 3f1c2a54-...
{ "addressId": "...", "shippingMethodId": "...", "paymentMethod": "cod", "expectedTotal": 548 }

GET /api/products/search?q=shirt&amp;category=clothing&amp;attributes=size:M,colour:Blue&amp;maxPrice=1000&amp;inStock=true&amp;sort=price_asc</pre>
<h3>Order of calls for a purchase</h3>
<ol><li><code>POST /api/cart/items</code></li><li><code>POST /api/checkout/validate</code> with the address, to get delivery options and the final total</li><li><code>POST /api/orders</code></li><li>For online payment, <code>POST /api/payments/initiate</code>. In development, finish with <code>POST /api/payments/:id/simulate</code>.</li></ol>

<h2>4. Database fields</h2>
<p><b class="new">added</b> marks a field that goes beyond the requirements document. Every record also has an <code>_id</code>, and normally <code>createdAt</code> and <code>updatedAt</code>.</p>
${names.map((n) => `<h3>${n} <span style="font-weight:400;color:#46515c">(${models[n].collection.name}) ${C[n][0]}</span></h3>${table(['Field', 'Type', 'Rules and notes'], fields[n].rows, 'f')}`).join('')}

<h2>5. API endpoints</h2>
<p>Admin can use every staff endpoint. Where access is "Signed in", customers only reach their own records.</p>
${grouped.map(([g, list]) => `<h3>${g}</h3>${table(['Method', 'Path', 'Purpose', 'Access'], list.map((e) => [e.method, `<code>${esc(e.path)}</code>`, e.what, e.access]), 'e')}`).join('')}

<h2>6. Status changes</h2>
<p>Any change not listed here is refused. Shipped and later order statuses are set by the shipment.</p>
<h3>Order</h3>${table(['From', 'To'], flow(constants.ORDER_TRANSITIONS), 'two')}
<h3>Shipment</h3>${table(['From', 'To'], flow(constants.SHIPMENT_TRANSITIONS), 'two')}
<h3>Return</h3>${table(['From', 'To'], flow(constants.RETURN_TRANSITIONS), 'two')}
<h3>Support ticket</h3>${table(['From', 'To'], flow(constants.TICKET_TRANSITIONS), 'two')}

<h2>7. Business rules in the code</h2>
${ul([
    '<b>Stock</b> is reserved when the order is placed, deducted at dispatch and released on cancellation.',
    '<b>Unpaid online orders</b> are cancelled after 30 minutes. A payment that arrives later creates a refund request.',
    '<b>Prices</b> are always calculated by the server. The best single promotion applies to each item, then the coupon.',
    '<b>Cash on delivery</b> is marked paid when the shipment is delivered.',
    '<b>Refunds</b> need approval by Finance or Admin and can never exceed the amount paid. Return refunds cover the items, not the delivery charge. Cancelling a paid order requests a full refund.',
    '<b>Returned goods</b> go back to stock only after inspection. For parcels returned to sender, staff record the stock movement by hand.',
    '<b>Products</b> are deactivated, never deleted, so old orders stay readable.',
    '<b>Reviews</b> are accepted only from customers who received the product, once each, and appear after approval.',
  ])}

<h2>8. Decisions and work remaining</h2>
<h3>Assumed defaults to confirm with the business owner</h3>
${table(['Topic', 'Current default'], [
    ['Business model', 'Single store, not a marketplace'], ['Currency and tax', 'INR; prices include tax; tax rate set per product'], ['Ordering', 'Customers must sign in; email verification is optional'],
    ['Cash on delivery', 'Allowed up to 50,000'], ['Quantity limit', '10 per item'], ['Customer cancellation', 'While the order is placed or confirmed'], ['Returns', '7 days after delivery'], ['Reviews', 'Staff approve each one'],
  ], 'two')}
<p>Except for the business model and the sign-in requirement, Admin can change these through <code>PATCH /api/admin/settings</code>, or per product for tax.</p>
<h3>Not included yet</h3>
${ul([
    '<b>Payment gateway.</b> Only a development simulator exists, and it is refused in production. A real gateway is added in <code>services/paymentProvider.js</code>. Until then, set <code>PAYMENT_PROVIDER=none</code> to run with cash on delivery only.',
    '<b>Email delivery.</b> Add SMTP details in <code>.env</code>. Until then, development emails are printed in the console.',
    '<b>SMS, mobile verification and courier integration.</b> These need a provider to be chosen. Tracking is entered by staff.',
    '<b>Invoices, guest checkout, and customer data export or deletion.</b> These depend on tax, legal and policy decisions.',
    '<b>Image storage.</b> Uploads are saved on the server disk. Use cloud storage if the host does not keep files.',
    '<b>Backups, monitoring and load testing.</b> Set these up with the hosting.',
  ])}
<h3>Known limits</h3>
${ul([
    'If the server stops in the middle of placing an order, stock can stay reserved without an order, and the customer\'s cart can be left empty. The stock history shows the affected order id.',
    'Search scans product names, which suits a small or medium catalogue. A very large one needs a search service.',
    'Request limits are counted per server process. Running several servers needs a shared store such as Redis.',
  ])}
</body></html>`;

const out = path.join(__dirname, '..', 'docs');
fs.mkdirSync(out, { recursive: true });
const htmlFile = path.join(os.tmpdir(), `ecom-docs-${process.pid}.html`);
fs.writeFileSync(htmlFile, html);
const pdf = path.join(out, 'Backend_Additional_Details.pdf');
const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((b) => b && fs.existsSync(b));
if (!browser) throw new Error('Chrome or Edge was not found. Set CHROME_PATH.');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-docs-'));
try {
  execFileSync(browser, ['--headless=new', '--disable-gpu', `--user-data-dir=${profile}`, '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(htmlFile).href], { stdio: 'ignore', timeout: 60000 });
} finally {
  fs.rmSync(htmlFile, { force: true });
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* browser may still hold a file */ }
}
console.log(`${pdf}: ${names.length} collections, ${endpoints.length} endpoints, ${totalAdded} added fields`);
