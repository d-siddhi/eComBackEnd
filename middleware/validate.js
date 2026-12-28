const ApiError = require('../utils/ApiError');

/** Validates body/query with zod. Parsed query values are placed on req.q (req.query is read-only in Express 5). */
module.exports = ({ body, query }) => Object.assign((req, res, next) => {
  const details = [];
  const run = (schema, value, where) => {
    const r = schema.safeParse(value ?? {});
    if (r.success) return r.data;
    for (const i of r.error.issues) details.push({ in: where, field: i.path.join('.'), message: i.message });
  };
  if (body) req.body = run(body, req.body, 'body');
  if (query) req.q = run(query, { ...req.query }, 'query');
  next(details.length ? ApiError.badRequest('Validation failed', 'VALIDATION_ERROR', details) : undefined);
}, { schemas: { body, query } }); // Read by scripts/generate-readme.js.
