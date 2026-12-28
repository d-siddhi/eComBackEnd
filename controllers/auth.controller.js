const bcrypt = require('bcryptjs');
const env = require('../config/env');
const { permissionsOf } = require('../config/rbac');
const ApiError = require('../utils/ApiError');
const { sha256 } = require('../utils/helpers');
const { User, Session } = require('../models');
const auth = require('../services/auth.service');

const COOKIE = 'refreshToken';
const cookieOptions = {
  httpOnly: true, secure: env.isProd || env.cookieSameSite === 'none', sameSite: env.cookieSameSite, path: '/api/auth',
};
const publicUser = (u) => ({
  id: u._id, firstName: u.firstName, lastName: u.lastName, email: u.email, phone: u.phone, roles: u.roles, permissions: permissionsOf(u.roles), avatarUrl: u.avatarUrl,
  isEmailVerified: u.isEmailVerified,
});

function sendSession(res, { user, accessToken, refreshToken }, status = 200) {
  res.cookie(COOKIE, refreshToken, { ...cookieOptions, maxAge: env.refreshDays * 86400000 });
  res.status(status).json({ success: true, data: { user: publicUser(user), accessToken, expiresIn: env.accessMinutes * 60 } });
}

module.exports = {
  async register(req, res) {
    const { password, ...fields } = req.body;
    if (await User.exists({ email: fields.email })) throw ApiError.conflict('An account with this email already exists', 'EMAIL_TAKEN');
    const user = await User.create({ ...fields, passwordHash: await auth.hashPassword(password) });
    await auth.sendVerification(user);
    sendSession(res, { user, ...(await auth.startSession(user, req)) }, 201);
  },
  async login(req, res) {
    sendSession(res, await auth.login(req.body.email, req.body.password, req));
  },
  async refresh(req, res) {
    sendSession(res, await auth.refresh(req.cookies[COOKIE]));
  },
  async logout(req, res) {
    await Session.updateOne({ _id: req.sessionId }, { revokedAt: new Date() });
    res.clearCookie(COOKIE, cookieOptions).json({ success: true, message: 'Signed out' });
  },
  async logoutAllDevices(req, res) {
    await auth.revokeSessions(req.user._id);
    res.clearCookie(COOKIE, cookieOptions).json({ success: true, message: 'Signed out on all devices' });
  },
  async verifyEmail(req, res) {
    const user = await User.findOneAndUpdate(
      { emailVerificationHash: sha256(req.body.token), emailVerificationExpiresAt: { $gt: new Date() } },
      { $set: { isEmailVerified: true, emailVerifiedAt: new Date() }, $unset: { emailVerificationHash: 1, emailVerificationExpiresAt: 1 } });
    if (!user) throw ApiError.badRequest('Verification link is invalid or expired', 'TOKEN_INVALID');
    res.json({ success: true, message: 'Email verified' });
  },
  async resendVerification(req, res) {
    if (!req.user.isEmailVerified) await auth.sendVerification(req.user);
    res.json({ success: true, message: 'If your email is not verified yet, a new link has been sent' });
  },
  async forgotPassword(req, res) {
    // Not awaited: neither the answer nor its timing reveals whether the account exists.
    auth.sendPasswordReset(req.body.email).catch((err) => console.error('Password reset failed:', err));
    res.json({ success: true, message: 'If an account exists for this email, a reset link has been sent' });
  },
  async resetPassword(req, res) {
    await auth.resetPassword(req.body.token, req.body.password);
    res.json({ success: true, message: 'Password changed. Please sign in.' });
  },
  async changePassword(req, res) {
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) throw ApiError.badRequest('Current password is incorrect', 'INVALID_CREDENTIALS');
    user.passwordHash = await auth.hashPassword(req.body.newPassword);
    user.passwordChangedAt = new Date();
    await user.save();
    await auth.revokeSessions(user._id, req.sessionId);
    res.json({ success: true, message: 'Password changed' });
  },
};
