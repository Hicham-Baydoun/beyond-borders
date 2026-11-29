// M1 Accounts and Access routes. Mounted under /api/v1.
// /auth, /staff (FR-ACC-06) and /branches.
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const env = require('../../config/env');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const schemas = require('./schemas');
const controller = require('./controller');

const router = express.Router();

// Stricter limit for the endpoints people could brute-force or use to send spam emails.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  handler: (_req, res) =>
    res.status(429).json({ error: 'Too many attempts from your network. Wait 15 minutes, then try again.' }),
});

router.post('/auth/register', publicRoute, authLimiter, validate({ body: schemas.register }), controller.register);
router.post('/auth/confirm', publicRoute, validate({ body: schemas.token }), controller.confirm);
router.post('/auth/confirm/resend', publicRoute, authLimiter, validate({ body: schemas.resend }), controller.resend);
router.post('/auth/login', publicRoute, authLimiter, validate({ body: schemas.login }), controller.login);
router.post('/auth/logout', publicRoute, controller.logout);
router.get('/auth/me', requireRole(Roles.CUSTOMER, Roles.AGENT, Roles.ADMINISTRATOR, Roles.SUPER_ADMIN), controller.me);

// FR-ACC-05 forgotten password (also completes staff invitations)
router.post('/auth/password/forgot', publicRoute, authLimiter, validate({ body: schemas.resend }), controller.forgotPassword);
router.post('/auth/password/reset', publicRoute, authLimiter, validate({ body: schemas.resetPassword }), controller.resetPassword);

// FR-ACC-06 staff accounts. Administrators and super admins; the service limits a branch administrator
// to the agents of their own branch.
const admin = requireRole(Roles.ADMINISTRATOR);
const idParam = validate.id;
router.get('/staff', admin, validate({ query: schemas.staffListQuery }), controller.listStaff);
router.post('/staff', admin, validate({ body: schemas.staffCreate }), controller.createStaff);
router.patch('/staff/:id', admin, idParam, validate({ body: schemas.staffUpdate }), controller.updateStaff);
router.post('/staff/:id/deactivate', admin, idParam, controller.deactivateStaff);
router.post('/staff/:id/invitation', admin, idParam, controller.resendStaffInvitation);
// Super admin only: set a new password for a staff member. Passwords are never shown, only replaced.
router.post('/staff/:id/password', requireRole(Roles.SUPER_ADMIN), idParam, validate({ body: schemas.staffSetPassword }), controller.setStaffPassword);

// Branches: a branch administrator can read their own branch; only a super admin changes them.
const superAdmin = requireRole(Roles.SUPER_ADMIN);
router.get('/branches', admin, controller.listBranches);
router.post('/branches', superAdmin, validate({ body: schemas.branchCreate }), controller.createBranch);
router.patch('/branches/:id', superAdmin, idParam, validate({ body: schemas.branchUpdate }), controller.updateBranch);
router.post('/branches/:id/deactivate', superAdmin, idParam, controller.deactivateBranch);
router.post('/branches/:id/reactivate', superAdmin, idParam, controller.reactivateBranch);

module.exports = router;
