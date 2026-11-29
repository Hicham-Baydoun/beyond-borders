// M1 Accounts and Access: turns HTTP requests into service calls.
const clock = require('../../lib/clock');
const service = require('./service');

const SESSION_COOKIE = 'bbtms.sid';

// Express 4 does not forward rejected promises, so every handler goes through this.
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

const promisify = (fn) => new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));

module.exports = {
  register: handle(async (req, res) => {
    const customer = await service.register(req.body);
    res.status(201).json({
      customer,
      message: 'Check your email to confirm your account. The link is valid for 24 hours.',
    });
  }),

  confirm: handle(async (req, res) => {
    await service.confirmEmail(req.body.token);
    res.json({ message: 'Your email is confirmed. You can log in now.' });
  }),

  resend: handle(async (req, res) => {
    await service.resendConfirmation(req.body.email);
    res.json({ message: 'If this email has an account waiting for confirmation, we sent a new link. Check your inbox.' });
  }),

  login: handle(async (req, res) => {
    const user = await service.login(req.body, { ip: req.ip });
    // A new session id after login prevents session fixation (FR-ACC-03).
    await promisify((cb) => req.session.regenerate(cb));
    // loginAt: lets a password reset end older sessions. lastSeen: the 30-minute idle timer (NFR-SEC-04).
    // Both use the staging clock, so tests can move time (middleware/sessionGuard.js).
    const now = clock.now().getTime();
    req.session.user = { kind: user.kind, id: user.id, role: user.role, name: user.name, loginAt: now, lastSeen: now };
    await promisify((cb) => req.session.save(cb));
    res.json({ user });
  }),

  forgotPassword: handle(async (req, res) => {
    await service.requestPasswordReset(req.body.email);
    res.json({ message: 'If this email is registered, we have sent you a link. It works for 30 minutes.' });
  }),

  resetPassword: handle(async (req, res) => {
    await service.resetPassword(req.body);
    res.json({ message: 'Your password is saved. Log in with your new password.' });
  }),

  // ---------- Staff accounts (FR-ACC-06) ----------

  listStaff: handle(async (req, res) => {
    res.json({ staff: await service.listStaff(actor(req), req.query) });
  }),

  createStaff: handle(async (req, res) => {
    const { staff, emailSent } = await service.createStaff(req.body, actor(req));
    res.status(201).json({
      staff,
      message: emailSent
        ? `Account created. ${staff.fullName} will get an email to choose a password (valid for 24 hours).`
        : 'Account created, but the invitation email could not be sent. Use "Send invitation again" in a moment.',
    });
  }),

  updateStaff: handle(async (req, res) => {
    res.json({ staff: await service.updateStaff(req.params.id, req.body, actor(req)) });
  }),

  deactivateStaff: handle(async (req, res) => {
    const staff = await service.deactivateStaff(req.params.id, actor(req));
    res.json({ staff, message: `${staff.fullName} can no longer log in. Any open session ended.` });
  }),

  resendStaffInvitation: handle(async (req, res) => {
    const { emailSent } = await service.resendStaffInvitation(req.params.id, actor(req));
    if (!emailSent) return res.status(502).json({ error: 'The email could not be sent. Try again in a few minutes.' });
    res.json({ message: 'A new invitation email is on its way. The link is valid for 24 hours.' });
  }),

  // ---------- Branches ----------

  listBranches: handle(async (req, res) => {
    res.json({ branches: await service.listBranches(actor(req)) });
  }),

  createBranch: handle(async (req, res) => {
    const branch = await service.createBranch(req.body, actor(req));
    res.status(201).json({ branch, message: `${branch.name} is ready. Add its administrator and agents on the Staff page.` });
  }),

  updateBranch: handle(async (req, res) => {
    res.json({ branch: await service.updateBranch(req.params.id, req.body, actor(req)) });
  }),

  deactivateBranch: handle(async (req, res) => {
    const branch = await service.deactivateBranch(req.params.id, actor(req));
    res.json({ branch, message: `${branch.name} is closed. Its past bookings and payments stay in the reports.` });
  }),

  reactivateBranch: handle(async (req, res) => {
    const branch = await service.reactivateBranch(req.params.id, actor(req));
    res.json({ branch, message: `${branch.name} is open again.` });
  }),

  logout: handle(async (req, res) => {
    if (req.session) await promisify((cb) => req.session.destroy(cb));
    res.clearCookie(SESSION_COOKIE);
    res.status(204).end();
  }),

  // The session guard has already reloaded the account; requireRole made sure there is one.
  me: (req, res) => res.json({ user: req.user }),
};

// Who did it: used for the permission checks (role, branch) and the audit events.
// req.user was reloaded from the database by the session guard on this request.
const actor = (req) => ({ kind: 'STAFF', id: req.user.id, name: req.user.name, role: req.user.role, branchId: req.user.branchId });
