const { z } = require('zod');
const { round2 } = require('../utils/helpers');

const id = z.string().regex(/^[a-f\d]{24}$/i, 'Must be a valid id');
const text = (max) => z.string().trim().min(1).max(max);
const optText = (max) => z.string().trim().max(max).optional();
const money = z.number().min(0).max(1e9).transform(round2);
const int = (min, max) => z.number().int().min(min).max(max);
const bool = z.boolean();
const status = z.enum(['active', 'inactive']);
const date = z.coerce.date();
const dateString = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Must be a date such as 2026-01-31');
// Only web links or files from this API, which blocks javascript: and data: links.
const url = z.string().trim().max(1000).refine((s) => /^https?:\/\/\S+$/i.test(s) || /^\/uploads\/[\w.-]+$/.test(s), 'Must be an http(s) URL or an /uploads path');
const phone = z.string().trim().regex(/^\+?[0-9][0-9 ()-]{6,18}$/, 'Must be a valid phone number');
const attributes = z.array(z.strictObject({ name: text(50), value: text(100) })).max(30);
const queryBool = z.enum(['true', 'false']).transform((v) => v === 'true');

const paging = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const list = (extra = {}) => z.object({ ...paging, ...extra });
/** PATCH body: every field optional, but at least one present. */
const patch = (schema) => schema.partial().refine((o) => Object.keys(o).length > 0, 'Provide at least one field to update');

module.exports = { z, id, text, optText, money, int, bool, status, date, dateString, url, phone, attributes, queryBool, list, patch };
