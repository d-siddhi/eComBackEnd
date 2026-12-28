const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const { sha256, randomToken } = require('../utils/helpers');
const { User, Session } = require('../models');
const { sendEmail } = require('./notification.service');

const hashPassword = (password) => bcrypt.hash(password, env.isTest ? 4 : 12);
// Compared when the email is unknown, so response time does not reveal which emails exist.
const dummyHash = hashPassword(randomToken());

const signAccessToken = (userId, sessionId) =>
  jwt.sign({ sid: String(sessionId) }, env.jwtSecret, { subject: String(userId), expiresIn: env.accessMinutes * 60, algorithm: 'HS256' });

async function startSession(user, req) {
  const refreshToken = randomToken();
  const session = await Session.create({
    user: user._id, refreshTokenHash: sha256(refreshToken), userAgent: req.get('user-agent'), ipAddress: req.ip,
    expiresAt: new Date(Date.now() + env.refreshDays * 86400000),
  });
  return { accessToken: signAccessToken(user._id, session._id), refreshToken };
}

async function login(email, password, req) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  const matches = await bcrypt.compare(password, user ? user.passwordHash : await dummyHash);
  if (!user || !matches) throw ApiError.unauthorized('Email or password is incorrect', 'INVALID_CREDENTIALS');
  if (user.accountStatus !== 'active') throw ApiError.forbidden('This account is not active', 'ACCOUNT_INACTIVE');
  user.lastLoginAt = new Date();
  await user.save();
  return { user, ...(await startSession(user, req)) };
}

/** Rotates the refresh token. Presenting an already-rotated token revokes the session (possible theft). */
async function refresh(token) {
  if (!token) throw ApiError.unauthorized('Refresh token is missing');
  const hash = sha256(token);
  const next = randomToken();
  const session = await Session.findOneAndUpdate(
    { refreshTokenHash: hash, revokedAt: null, expiresAt: { $gt: new Date() } },
    { refreshTokenHash: sha256(next), previousTokenHash: hash, lastUsedAt: new Date() },
    { returnDocument: 'after' },
  );
  if (!session) {
    // Two browser tabs can refresh together, so a reuse within 10 seconds is refused without ending the session.
    await Session.updateMany({ previousTokenHash: hash, revokedAt: null, lastUsedAt: { $lt: new Date(Date.now() - 10000) } }, { revokedAt: new Date() });
    throw ApiError.unauthorized('Session has ended. Please sign in again.', 'SESSION_ENDED');
  }
  const user = await User.findById(session.user);
  if (!user || user.accountStatus !== 'active') throw ApiError.unauthorized('Session has ended', 'SESSION_ENDED');
  return { user, accessToken: signAccessToken(user._id, session._id), refreshToken: next };
}

const revokeSessions = (userId, exceptSessionId) => Session.updateMany(
  { user: userId, revokedAt: null, ...(exceptSessionId && { _id: { $ne: exceptSessionId } }) },
  { revokedAt: new Date() },
);

async function sendVerification(user) {
  const token = randomToken();
  await User.updateOne({ _id: user._id }, { emailVerificationHash: sha256(token), emailVerificationExpiresAt: new Date(Date.now() + 86400000) });
  sendEmail(user.email, 'Verify your email address', `Confirm your email (valid for 24 hours):\n${env.frontendUrl}/auth/verify-email?token=${token}`);
}

async function sendPasswordReset(email) {
  const user = await User.findOne({ email: email.toLowerCase(), accountStatus: 'active' });
  if (!user) return;
  const token = randomToken();
  await User.updateOne({ _id: user._id }, { passwordResetHash: sha256(token), passwordResetExpiresAt: new Date(Date.now() + 30 * 60000) });
  sendEmail(user.email, 'Reset your password', `Set a new password (valid for 30 minutes):\n${env.frontendUrl}/auth/reset-password?token=${token}`);
}

async function resetPassword(token, password) {
  const user = await User.findOneAndUpdate(
    { passwordResetHash: sha256(token), passwordResetExpiresAt: { $gt: new Date() } },
    { $set: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() }, $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1 } },
  );
  if (!user) throw ApiError.badRequest('Reset link is invalid or expired', 'TOKEN_INVALID');
  await revokeSessions(user._id);
}

module.exports = { hashPassword, startSession, login, refresh, revokeSessions, sendVerification, sendPasswordReset, resetPassword };
