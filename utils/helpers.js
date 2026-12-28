const crypto = require('crypto');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = () => crypto.randomBytes(32).toString('hex');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const publicNumber = (prefix) =>
  `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const sameId = (a, b) => String(a?._id ?? a ?? '') === String(b?._id ?? b ?? '');

/** Splits an amount over weights, to the cent, so that the parts always add up to the amount. */
function allocate(amount, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!total) return weights.map(() => 0);
  let cumulative = 0;
  let given = 0;
  return weights.map((w) => {
    cumulative += w;
    const upTo = Math.round((amount * 100 * cumulative) / total);
    const part = upTo - given;
    given = upTo;
    return part / 100;
  });
}

/** Runs a paginated find and returns the standard list envelope. */
async function paginate(Model, filter, { page = 1, limit = 20 }, { sort = { createdAt: -1 }, populate = [], select } = {}) {
  const [data, total] = await Promise.all([
    Model.find(filter).sort({ ...sort, _id: -1 }).skip((page - 1) * limit).limit(limit).select(select).populate(populate),
    Model.countDocuments(filter),
  ]);
  return { success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

/** Builds a createdAt-style range. A date-only "to" includes that whole day (UTC). */
function dateRange(from, to) {
  if (!from && !to) return undefined;
  const range = {};
  if (from) range.$gte = new Date(from);
  if (to) {
    const end = new Date(to);
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) range.$lt = new Date(end.getTime() + 86400000);
    else range.$lte = end;
  }
  return range;
}

/** CSV with formula-injection protection for spreadsheet programs. */
function toCsv(rows) {
  if (!rows.length) return '';
  const cell = (v) => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols = Object.keys(rows[0]);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

module.exports = { round2, sha256, randomToken, escapeRegex, slugify, publicNumber, sameId, allocate, paginate, dateRange, toCsv };
