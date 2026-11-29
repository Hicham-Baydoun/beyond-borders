// Small helpers every module controller uses.

// Express 4 does not forward rejected promises, so every async handler goes through this.
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

// Turns a callback-style session call into a promise: await sessionCall((cb) => req.session.save(cb)).
const sessionCall = (fn) => new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));

// Who did it: used for permission checks (role, branch) and audit events.
// req.user was reloaded from the database by the session guard on this request.
const actor = (req) => ({ kind: 'STAFF', id: req.user.id, name: req.user.name, role: req.user.role, branchId: req.user.branchId });

module.exports = { handle, sessionCall, actor };
