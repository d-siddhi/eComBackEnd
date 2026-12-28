const jwt = require('jsonwebtoken');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const { ROLES, can, rolesWith } = require('../config/rbac');
const { User, Session } = require('../models');

async function loadUser(req) {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme !== 'Bearer' || !token) return null;
  let claims;
  try {
    claims = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw ApiError.unauthorized('Access token is invalid or expired', 'TOKEN_INVALID');
  }
  // Checking the session on each request makes logout, suspension and role changes immediate.
  const [user, session] = await Promise.all([
    User.findById(claims.sub),
    Session.findOne({ _id: claims.sid, user: claims.sub, revokedAt: null, expiresAt: { $gt: new Date() } }),
  ]);
  if (!user || !session || user.accountStatus !== 'active') throw ApiError.unauthorized('Session has ended', 'SESSION_ENDED');
  req.user = user;
  req.sessionId = session._id;
  return user;
}

async function authenticate(req, res, next) {
  if (!(await loadUser(req))) throw ApiError.unauthorized();
  next();
}

async function optionalAuth(req, res, next) {
  await loadUser(req);
  next();
}

/** Lets a request through if the user holds at least one of the permissions. See config/rbac.js. */
function allow(...permissions) {
  const check = (req, res, next) => next(can(req.user, ...permissions) ? undefined : ApiError.forbidden());
  check.roles = rolesWith(...permissions);
  return check;
}

/** Checking out turns a user into a buyer, so nobody has to ask for permission to buy. */
async function becomeBuyer(req, res, next) {
  if (!can(req.user, 'orders.place')) {
    await User.updateOne({ _id: req.user._id }, { $addToSet: { roles: ROLES.BUYER } });
    req.user = await User.findById(req.user._id);
  }
  next();
}

module.exports = { authenticate, optionalAuth, allow, becomeBuyer };
