const ApiError = require('../utils/ApiError');

const notFound = (req, res, next) => next(new ApiError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`));

function normalize(err) {
  if (err instanceof ApiError) return err;
  if (err.name === 'ValidationError' && err.errors) {
    return ApiError.badRequest('Validation failed', 'VALIDATION_ERROR',
      Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })));
  }
  if (err.name === 'CastError') return ApiError.badRequest(`Invalid value for ${err.path}`, 'VALIDATION_ERROR');
  if (err.name === 'VersionError') return ApiError.conflict('The record was changed by another request. Please retry.', 'STALE_RECORD');
  if (err.code === 11000) {
    const fields = Object.keys(err.keyPattern || {});
    return ApiError.conflict(`A record with the same ${fields.join(', ')} already exists`, 'DUPLICATE', { fields });
  }
  if (err.name === 'MulterError') return ApiError.badRequest(err.message, 'UPLOAD_ERROR');
  if (err.type === 'entity.parse.failed') return ApiError.badRequest('Request body is not valid JSON', 'INVALID_JSON');
  if (err.type === 'entity.too.large') return new ApiError(413, 'BODY_TOO_LARGE', 'Request body is too large');
  return null;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const known = normalize(err);
  if (!known) console.error(`${req.method} ${req.path}`, err);
  if (res.headersSent) return next(err);
  const { status, code, message, details } = known || new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong');
  res.status(status).json({ success: false, error: { code, message, ...(details && { details }) } });
}

module.exports = { notFound, errorHandler };
