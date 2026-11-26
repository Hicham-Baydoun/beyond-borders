// M1 Accounts and Access: business rules. Other modules call these functions, never the repository.
// FR-ACC-01 registration, FR-ACC-02 email confirmation, FR-ACC-03 login and lockout.
const bcrypt = require('bcryptjs');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const { newToken, hashToken } = require('../../lib/crypto');
const mailer = require('../../lib/mailer');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, unauthorized, forbidden, notFound, conflict, gone, locked } = require('../../lib/errors');
const repo = require('./repository');

const BCRYPT_COST = 12;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const CONFIRM_HOURS = 24;

const MSG = {
  duplicate: 'An account with this email already exists. Log in with it instead.',
  wrongLogin: 'Wrong email or password. Check both and try again.',
  locked: `Your account is locked for ${LOCK_MINUTES} minutes because of too many failed attempts. Wait ${LOCK_MINUTES} minutes, then try again.`,
  unconfirmed: 'Please confirm your email address first. We can send you a new link.',
  deactivated: 'This account has been deactivated. Contact your administrator.',
  badLink: 'This confirmation link is not valid. Check that you copied the whole link, or request a new one.',
  usedLink: 'This link has already been used. You can log in now.',
  expiredLink: 'This link has expired. Request a new confirmation email.',
};

// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await bcrypt.hash('not-a-real-password-1', BCRYPT_COST));

const addMinutes = (date, m) => new Date(date.getTime() + m * 60_000);

// Shape stored in the session and returned by /auth/me. role: CUSTOMER | AGENT | ADMINISTRATOR.
function sessionUser(kind, account) {
  return {
    kind,
    id: account.id,
    role: kind === 'STAFF' ? account.role : 'CUSTOMER',
    name: account.fullName,
    email: account.email,
  };
}

// Emails are unique across customers and staff (FR-ACC-03 lookup order: staff first).
async function findAccountByEmail(email) {
  const staff = await repo.findStaffByEmail(email);
  if (staff) return { kind: 'STAFF', account: staff };
  const customer = await repo.findCustomerByEmail(email);
  if (customer) return { kind: 'CUSTOMER', account: customer };
  return null;
}

// One helper for every emailed link (FR-ACC-02, FR-ACC-05, FR-ACC-06, later FR-CUS-01).
// Stores only the SHA-256 of the token and returns the link to put in the email.
// owner: { customerId } or { staffId }
async function issueToken(purpose, owner, minutes, pagePath) {
  const { token, tokenHash } = newToken();
  await repo.createToken({ purpose, tokenHash, expiresAt: addMinutes(clock.now(), minutes), ...owner });
  const link = `${env.CLIENT_URL}${pagePath}${pagePath.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  if (env.NODE_ENV === 'development') console.log(`[dev] ${purpose} link: ${link}`);
  return link;
}

async function sendConfirmation(customer) {
  const link = await issueToken('CONFIRM_EMAIL', { customerId: customer.id }, CONFIRM_HOURS * 60, '/confirm');
  await mailer.send({
    to: customer.email,
    subject: 'Confirm your Beyond Borders account',
    text: `Hello ${customer.fullName},\n\nConfirm your email address to activate your account:\n${link}\n\nThe link works once and expires in ${CONFIRM_HOURS} hours.\n\nBeyond Borders Travel`,
    html: `<p>Hello ${escapeHtml(customer.fullName)},</p><p>Confirm your email address to activate your account:</p><p><a href="${link}">Confirm my email</a></p><p>The link works once and expires in ${CONFIRM_HOURS} hours.</p><p>Beyond Borders Travel</p>`,
  });
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// FR-ACC-01. Public registration only ever creates customers.
async function register({ fullName, email, phone, password }) {
  if (await findAccountByEmail(email)) throw conflict(MSG.duplicate);
  let customer;
  try {
    customer = await repo.createCustomer({
      fullName,
      email,
      phone,
      phoneDigits: phone.replace(/\D/g, ''),
      passwordHash: await bcrypt.hash(password, BCRYPT_COST),
      status: 'UNCONFIRMED',
    });
  } catch (err) {
    if (err?.code === 'P2002') throw conflict(MSG.duplicate); // two registrations at the same moment
    throw err;
  }
  await sendConfirmation(customer);
  emit(Events.CUSTOMER_REGISTERED, { customerId: customer.id });
  return { id: customer.id, email: customer.email, status: customer.status };
}

// FR-ACC-02
async function confirmEmail(token) {
  const record = await repo.findToken(hashToken(token));
  if (!record || record.purpose !== 'CONFIRM_EMAIL' || !record.customerId) throw badRequest(MSG.badLink);
  if (record.usedAt) throw conflict(MSG.usedLink);
  const now = clock.now();
  if (record.expiresAt <= now) throw gone(MSG.expiredLink);
  const result = await repo.useConfirmToken(record.id, record.customerId, now);
  // 'not_unconfirmed': already active (another link was used) or deactivated; the link never changes the status.
  if (result !== 'ok') throw conflict(MSG.usedLink);
  emit(Events.CUSTOMER_CONFIRMED, { customerId: record.customerId });
}

// Always succeeds from the caller's view, so it never reveals which emails have accounts.
async function resendConfirmation(email) {
  const customer = await repo.findCustomerByEmail(email);
  if (customer && customer.status === 'UNCONFIRMED') await sendConfirmation(customer);
}

// FR-ACC-03. Returns the session user; the controller stores it in a fresh session.
async function login({ email, password }, meta = {}) {
  const found = await findAccountByEmail(email);
  if (!found) {
    await bcrypt.compare(password, await getDummyHash());
    emit(Events.LOGIN_FAILED, { email, reason: 'UNKNOWN_EMAIL', ...meta });
    throw unauthorized(MSG.wrongLogin);
  }
  const { kind, account } = found;
  const now = clock.now();

  if (account.lockedUntil && account.lockedUntil > now) {
    emit(Events.LOGIN_FAILED, { kind, id: account.id, reason: 'LOCKED', ...meta });
    throw locked(MSG.locked, { lockedUntil: account.lockedUntil });
  }

  const passwordOk = account.passwordHash ? await bcrypt.compare(password, account.passwordHash) : false;
  if (!passwordOk) {
    // A lock that has run out starts a fresh count. Only clear the exact expired lock we read,
    // so a lock set meanwhile by a concurrent failed login is never wiped.
    if (account.lockedUntil) await repo.clearExpiredLock(kind, account.id, account.lockedUntil);
    const updated = await repo.addFailedLogin(kind, account.id);
    emit(Events.LOGIN_FAILED, { kind, id: account.id, reason: 'WRONG_PASSWORD', ...meta });
    if (updated.failedLoginCount >= MAX_FAILED_LOGINS) {
      const lockedUntil = addMinutes(now, LOCK_MINUTES);
      await repo.lockUnlessLocked(kind, account.id, lockedUntil, now);
      emit(Events.ACCOUNT_LOCKED, { kind, id: account.id, lockedUntil, ...meta });
      throw locked(MSG.locked, { lockedUntil });
    }
    throw unauthorized(MSG.wrongLogin);
  }

  if (account.failedLoginCount !== 0 || account.lockedUntil) {
    // Reset only if no active lock appeared since we read the account (a concurrent 5th failure).
    // If one did, refuse this login too, exactly like the lock check at the top.
    const { count } = await repo.resetLoginStateUnlessLocked(kind, account.id, now);
    if (count === 0) {
      emit(Events.LOGIN_FAILED, { kind, id: account.id, reason: 'LOCKED', ...meta });
      throw locked(MSG.locked);
    }
  }
  if (account.status === 'UNCONFIRMED') throw forbidden(MSG.unconfirmed, { code: 'UNCONFIRMED' });
  if (account.status === 'DEACTIVATED') throw forbidden(MSG.deactivated, { code: 'DEACTIVATED' });

  const user = sessionUser(kind, account);
  emit(Events.LOGIN_SUCCEEDED, { kind, id: account.id, ...meta });
  return user;
}

// Reloads the user on every API request (middleware/sessionGuard.js), so:
// - a deactivated account loses access on its next click (FR-ACC-06, TC-ACC-06-03);
// - a role change applies on the next request (TC-ACC-06-02);
// - a password reset ends sessions started before it (FR-ACC-05).
// sessionData.loginAt is the login time in ms; sessions from before it was recorded count as 0.
async function getSessionUser(sessionData) {
  if (!sessionData) return null;
  const account =
    sessionData.kind === 'STAFF' ? await repo.findStaffById(sessionData.id) : await repo.findCustomerById(sessionData.id);
  if (!account || account.status !== 'ACTIVE') return null;
  if (account.sessionsRevokedAt && (sessionData.loginAt ?? 0) < account.sessionsRevokedAt.getTime()) return null;
  return sessionUser(sessionData.kind, account);
}

// ---------- FR-ACC-05 Forgotten password ----------

const RESET_MINUTES = 30;
const SET_PASSWORD_HOURS = 24;

Object.assign(MSG, {
  resetBadLink: 'This password link is not valid. Check that you copied the whole link, or request a new one.',
  resetUsed: 'This link has already been used. Request a new link if you still need to change your password.',
  resetExpired: 'This link has expired. Request a new password link and use it within 30 minutes.',
  setExpired: 'This invitation link has expired. Ask your administrator to send you a new one.',
  resetDeactivated: 'This account has been deactivated. Contact your administrator.',
});

// Always ends the same way, whether or not the email has an account (no account enumeration).
// Only active accounts get a link: unconfirmed customers must confirm first, deactivated users are refused.
async function requestPasswordReset(email) {
  const found = await findAccountByEmail(email);
  if (!found || found.account.status !== 'ACTIVE') return;
  const { kind, account } = found;
  const owner = kind === 'STAFF' ? { staffId: account.id } : { customerId: account.id };
  const link = await issueToken('RESET_PASSWORD', owner, RESET_MINUTES, '/reset-password');
  await mailer.send({
    to: account.email,
    subject: 'Reset your Beyond Borders password',
    text: `Hello ${account.fullName},\n\nSomeone (hopefully you) asked to reset your password. Choose a new one here:\n${link}\n\nThe link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.\n\nBeyond Borders Travel`,
    html: `<p>Hello ${escapeHtml(account.fullName)},</p><p>Someone (hopefully you) asked to reset your password.</p><p><a href="${link}">Choose a new password</a></p><p>The link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.</p><p>Beyond Borders Travel</p>`,
  });
  emit(Events.PASSWORD_RESET_REQUESTED, { kind, id: account.id });
}

// Also completes the set-password invitation of new staff (purpose SET_PASSWORD).
async function resetPassword({ token, newPassword }) {
  const record = await repo.findToken(hashToken(token));
  if (!record || !['RESET_PASSWORD', 'SET_PASSWORD'].includes(record.purpose)) throw badRequest(MSG.resetBadLink);
  if (record.usedAt) throw conflict(MSG.resetUsed);
  const now = clock.now();
  if (record.expiresAt <= now) throw gone(record.purpose === 'SET_PASSWORD' ? MSG.setExpired : MSG.resetExpired);
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  const result = await repo.useResetToken(record, passwordHash, now);
  if (result === 'used') throw conflict(MSG.resetUsed);
  if (result === 'deactivated') throw forbidden(MSG.resetDeactivated, { code: 'DEACTIVATED' });
  const kind = record.staffId ? 'STAFF' : 'CUSTOMER';
  emit(Events.PASSWORD_CHANGED, { kind, id: record.staffId ?? record.customerId, purpose: record.purpose });
}

// ---------- FR-ACC-06 Staff accounts (administrator only) ----------

Object.assign(MSG, {
  staffNotFound: 'We could not find this staff account. Refresh the list and try again.',
  notYourself: 'You cannot deactivate your own account. Ask another administrator to do it.',
  lastAdmin: 'This is the last active administrator. Make another person an administrator first.',
  alreadyDeactivated: 'This account is already deactivated.',
});

// Never sends the password hash out; only whether a password has been set yet.
const staffDto = ({ passwordHash, ...s }) => ({ ...s, hasPassword: Boolean(passwordHash) });

async function listStaff() {
  return (await repo.listStaff()).map(staffDto);
}

async function sendStaffInvitation(staff) {
  const link = await issueToken('SET_PASSWORD', { staffId: staff.id }, SET_PASSWORD_HOURS * 60, '/reset-password?welcome=1');
  const roleName = staff.role === 'ADMINISTRATOR' ? 'administrator' : 'travel agent';
  return mailer.send({
    to: staff.email,
    subject: 'Your Beyond Borders staff account',
    text: `Hello ${staff.fullName},\n\nAn account was created for you as ${roleName}. Choose your password here:\n${link}\n\nThe link works once and expires in ${SET_PASSWORD_HOURS} hours.\n\nBeyond Borders Travel`,
    html: `<p>Hello ${escapeHtml(staff.fullName)},</p><p>An account was created for you as ${roleName}.</p><p><a href="${link}">Choose my password</a></p><p>The link works once and expires in ${SET_PASSWORD_HOURS} hours.</p><p>Beyond Borders Travel</p>`,
  });
}

// actor: the logged-in administrator ({ id, name }), for the audit events (FR-ADM-01 listens to them).
async function createStaff({ fullName, email, role }, actor) {
  if (await findAccountByEmail(email)) throw conflict(MSG.duplicate.replace('Log in with it instead.', 'Use another email address.'));
  let staff;
  try {
    staff = await repo.createStaff({ fullName, email, role, status: 'ACTIVE' });
  } catch (err) {
    if (err?.code === 'P2002') throw conflict('An account with this email already exists. Use another email address.');
    throw err;
  }
  const emailSent = await sendStaffInvitation(staff);
  emit(Events.STAFF_CREATED, { actor, staffId: staff.id, role });
  return { staff: staffDto(staff), emailSent };
}

async function findStaffOrFail(id) {
  const staff = await repo.findStaffById(id);
  if (!staff) throw notFound(MSG.staffNotFound);
  return staff;
}

async function updateStaff(id, changes, actor) {
  const before = await findStaffOrFail(id);
  const updated = await repo.changeStaffKeepingAnAdmin(id, changes);
  if (updated === 'last_admin') throw conflict(MSG.lastAdmin);
  const changed = Object.fromEntries(
    Object.entries(changes).filter(([k, v]) => before[k] !== v).map(([k, v]) => [k, { from: before[k], to: v }]),
  );
  if (Object.keys(changed).length) emit(Events.STAFF_UPDATED, { actor, staffId: id, changed });
  return staffDto(updated);
}

// The deactivated user's sessions end on their next request: getSessionUser refuses any non-active account.
async function deactivateStaff(id, actor) {
  if (id === actor.id) throw conflict(MSG.notYourself);
  const before = await findStaffOrFail(id);
  if (before.status === 'DEACTIVATED') throw conflict(MSG.alreadyDeactivated);
  const updated = await repo.changeStaffKeepingAnAdmin(id, { status: 'DEACTIVATED', sessionsRevokedAt: clock.now() });
  if (updated === 'last_admin') throw conflict(MSG.lastAdmin);
  emit(Events.STAFF_DEACTIVATED, { actor, staffId: id });
  return staffDto(updated);
}

// Sends a fresh set-password link, for a lost or expired invitation.
async function resendStaffInvitation(id, actor) {
  const staff = await findStaffOrFail(id);
  if (staff.status !== 'ACTIVE') throw conflict('This account is deactivated, so it cannot get an invitation.');
  if (staff.passwordHash) throw conflict('This person has already set a password. They can use "Forgot password" on the login page.');
  const emailSent = await sendStaffInvitation(staff);
  emit(Events.STAFF_INVITED, { actor, staffId: id });
  return { emailSent };
}

module.exports = {
  register,
  confirmEmail,
  resendConfirmation,
  login,
  getSessionUser,
  requestPasswordReset,
  resetPassword,
  listStaff,
  createStaff,
  updateStaff,
  deactivateStaff,
  resendStaffInvitation,
  MSG,
};
