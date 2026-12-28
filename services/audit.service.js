const { AuditLog } = require('../models');

/** Records who did what. Pass only safe values in "changes", never passwords or tokens. */
module.exports = function audit(req, action, resourceType, resourceId, { reason, changes } = {}) {
  return AuditLog.create({
    actor: req.user?._id, actorEmail: req.user?.email, action, resourceType, resourceId: String(resourceId), reason, changes, ipAddress: req.ip,
  });
};
