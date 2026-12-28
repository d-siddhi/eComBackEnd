class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  static badRequest(msg, code = 'BAD_REQUEST', details) { return new ApiError(400, code, msg, details); }
  static unauthorized(msg = 'Authentication required', code = 'UNAUTHORIZED') { return new ApiError(401, code, msg); }
  static forbidden(msg = 'You do not have permission for this action', code = 'FORBIDDEN') { return new ApiError(403, code, msg); }
  static notFound(what = 'Resource') { return new ApiError(404, 'NOT_FOUND', `${what} not found`); }
  static conflict(msg, code = 'CONFLICT', details) { return new ApiError(409, code, msg, details); }
}
module.exports = ApiError;
