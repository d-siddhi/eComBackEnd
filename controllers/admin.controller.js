const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const auth = require('../services/auth.service');
const { paginate, escapeRegex, dateRange, sameId } = require('../utils/helpers');
const { ROLES, ROLE_INFO, ADMINISTRATOR_ROLES, PERMISSIONS, can } = require('../config/rbac');
const { User, Setting, AuditLog } = require('../models');

const administrator = (roles = []) => roles.some((r) => ADMINISTRATOR_ROLES.includes(r));
/** Admins manage everyone except administrators, so nobody can raise their own access. */
function assertMayManage(actor, ...roleLists) {
  if (roleLists.some(administrator) && !can(actor, 'admins.manage')) throw ApiError.forbidden('Only a super admin can manage administrators');
}

module.exports = {
  /** Every role with its permissions and how many people hold it. */
  async listRoles(req, res) {
    const counts = await User.aggregate([{ $unwind: '$roles' }, { $group: { _id: '$roles', count: { $sum: 1 } } }]);
    res.json({
      success: true,
      data: {
        roles: Object.entries(ROLE_INFO).map(([role, info]) => ({ role, ...info, people: counts.find((c) => c._id === role)?.count || 0, permissions: Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].roles.includes(role)) })),
        permissions: Object.entries(PERMISSIONS).map(([key, { group, label }]) => ({ key, group, label })),
      },
    });
  },
  async listUsers(req, res) {
    const { role, accountStatus, q } = req.q;
    const re = q && new RegExp(escapeRegex(q), 'i');
    const filter = { ...(role && { roles: role }), ...(accountStatus && { accountStatus }), ...(re && { $or: [{ email: re }, { firstName: re }, { lastName: re }, { phone: re }] }) };
    res.json(await paginate(User, filter, req.q, { select: '-recentlyViewed' }));
  },
  async createStaffAccount(req, res) {
    const { password, ...fields } = req.body;
    assertMayManage(req.user, fields.roles);
    const user = await User.create({ ...fields, passwordHash: await auth.hashPassword(password), isEmailVerified: true, emailVerifiedAt: new Date(), createdBy: req.user._id });
    await audit(req, 'user.create', 'User', user._id, { changes: { roles: user.roles } });
    res.status(201).json({ success: true, data: await User.findById(user._id) });
  },
  async updateUser(req, res) {
    const user = await User.findById(req.params.id);
    if (!user) throw ApiError.notFound('User');
    const { roles, accountStatus } = req.body;
    assertMayManage(req.user, user.roles, roles);
    if (roles) {
      // The seller role belongs to an approved shop, so it is only changed on the Sellers page.
      const sells = user.roles.includes(ROLES.SELLER);
      if (roles.includes(ROLES.SELLER) && !sells) throw ApiError.conflict('Approve the seller application under Sellers instead', 'SELLER_APPROVAL_REQUIRED');
      if (sells && administrator(roles)) throw ApiError.conflict('Administrators cannot also be sellers', 'NOT_ALLOWED');
      if (sells && !roles.includes(ROLES.SELLER)) roles.push(ROLES.SELLER);
    }
    const losesAdmin = (roles && !roles.includes(ROLES.SUPER_ADMIN)) || (accountStatus && accountStatus !== 'active');
    // Another super admin must do this, so the store can never be left without one.
    if (sameId(user, req.user) && losesAdmin) throw ApiError.conflict('You cannot remove your own administrator access', 'SELF_LOCKOUT');
    user.set(req.body);
    await user.save();
    if (accountStatus && accountStatus !== 'active') await auth.revokeSessions(user._id);
    await audit(req, 'user.update', 'User', user._id, { changes: req.body });
    res.json({ success: true, data: user });
  },
  async getSettings(req, res) {
    res.json({ success: true, data: await Setting.current() });
  },
  async updateSettings(req, res) {
    await Setting.current();
    const settings = await Setting.findOneAndUpdate({ key: 'store' }, req.body, { returnDocument: 'after', runValidators: true });
    await audit(req, 'settings.update', 'Setting', settings._id, { changes: req.body });
    res.json({ success: true, data: settings });
  },
  async listAuditLogs(req, res) {
    const { from, to, page, limit, ...filter } = req.q;
    const createdAt = dateRange(from, to);
    res.json(await paginate(AuditLog, { ...filter, ...(createdAt && { createdAt }) }, { page, limit }));
  },
};
