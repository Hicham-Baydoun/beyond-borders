// Role checks on every API route (FR-ACC-04). React route guards only hide pages;
// this is the real access control.
//
// After login, M1 sets: req.session.user = { kind: 'CUSTOMER' | 'STAFF', id, role, name }
// where role is 'CUSTOMER', 'AGENT', 'ADMINISTRATOR' (one branch) or 'SUPER_ADMIN' (head office, every branch).
const { unauthorized, forbidden } = require('../lib/errors');

const Roles = Object.freeze({
  CUSTOMER: 'CUSTOMER',
  AGENT: 'AGENT',
  ADMINISTRATOR: 'ADMINISTRATOR',
  SUPER_ADMIN: 'SUPER_ADMIN',
});

// A super admin can do everything an administrator can, so routes keep saying requireRole(Roles.ADMINISTRATOR).
// Which branch's data they then see is decided by the service (accounts.branchScope).
const roleAllows = (role, allowed) =>
  allowed.includes(role) || (role === Roles.SUPER_ADMIN && allowed.includes(Roles.ADMINISTRATOR));

// Why there is no user: the session guard (middleware/sessionGuard.js) may have just ended it.
const ENDED = {
  SESSION_EXPIRED: 'You were logged out after 30 minutes without activity. Log in again to continue.',
  SESSION_ENDED: 'Your session has ended. Log in again to continue.',
};
const notLoggedIn = (req) =>
  req.sessionEnded ? unauthorized(ENDED[req.sessionEnded], { code: req.sessionEnded }) : unauthorized();

function requireAuth(req, _res, next) {
  if (!req.session?.user) return next(notLoggedIn(req));
  next();
}

// Usage: router.get('/x', requireRole(Roles.AGENT, Roles.ADMINISTRATOR), handler)
// requireRole(Roles.SUPER_ADMIN) is for head-office-only functions (branches, branch administrators).
function requireRole(...allowed) {
  return function requireRoleCheck(req, _res, next) {
    const user = req.session?.user;
    if (!user) return next(notLoggedIn(req));
    if (!roleAllows(user.role, allowed)) return next(forbidden('Your role cannot use this function. Ask an administrator if you need access.'));
    next();
  };
}

// Marks a route as open to visitors on purpose. Every route needs requireAuth, requireRole or
// publicRoute; tests/routeGuards.test.js fails the build otherwise (FR-ACC-04).
function publicRoute(_req, _res, next) {
  next();
}

module.exports = { Roles, requireAuth, requireRole, publicRoute };
