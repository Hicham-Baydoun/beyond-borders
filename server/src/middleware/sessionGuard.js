// Runs on every API request that carries a logged-in session (mounted on /api in app.js).
//
// 1. Idle timeout (NFR-SEC-04): more than 30 minutes since the last request ends the session. The time
//    comes from the staging clock (lib/clock.js), so TC-SEC-04-01 can move time instead of waiting.
//    The cookie's own maxAge (middleware/session.js) is the same limit in real time.
// 2. Live account check: reloads the account, so deactivation (FR-ACC-06), a password reset that ended
//    other sessions (FR-ACC-05) and role changes apply on the very next request.
//
// When the session ends, the request continues as a visitor. requireAuth / requireRole then answer
// 401 with details.code SESSION_EXPIRED or SESSION_ENDED, and the client shows the right message.
const clock = require('../lib/clock');
const accounts = require('../modules/m01-accounts/service');

const IDLE_LIMIT_MS = 30 * 60 * 1000;

const destroy = (req) => new Promise((resolve, reject) => req.session.destroy((err) => (err ? reject(err) : resolve())));

async function sessionGuard(req, _res, next) {
  try {
    const data = req.session?.user;
    if (!data) return next();

    const now = clock.now().getTime();
    if (data.lastSeen !== undefined && now - data.lastSeen > IDLE_LIMIT_MS) {
      await destroy(req);
      req.sessionEnded = 'SESSION_EXPIRED';
      return next();
    }

    const fresh = await accounts.getSessionUser(data);
    if (!fresh) {
      await destroy(req);
      req.sessionEnded = 'SESSION_ENDED';
      return next();
    }

    req.user = fresh;
    req.session.user = { ...data, role: fresh.role, name: fresh.name, lastSeen: now };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { sessionGuard, IDLE_LIMIT_MS };
