// M1 Accounts and Access: database access through Prisma. Only this module's tables
// (customer, staff_user, auth_token).
const prisma = require('../../lib/prisma');

const findStaffByEmail = (email) => prisma.staffUser.findUnique({ where: { email } });
const findCustomerByEmail = (email) => prisma.customer.findUnique({ where: { email } });
const findStaffById = (id) => prisma.staffUser.findUnique({ where: { id } });
const findCustomerById = (id) => prisma.customer.findUnique({ where: { id } });

const createCustomer = (data) => prisma.customer.create({ data });

// kind: 'CUSTOMER' | 'STAFF'
function updateAccount(kind, id, data) {
  const table = kind === 'STAFF' ? prisma.staffUser : prisma.customer;
  return table.update({ where: { id }, data });
}

// Atomic increment, so two wrong passwords sent at the same moment both count.
function addFailedLogin(kind, id) {
  return updateAccount(kind, id, { failedLoginCount: { increment: 1 } });
}

const accounts = (kind) => (kind === 'STAFF' ? prisma.staffUser : prisma.customer);

// The lockout updates below are conditional, so concurrent logins cannot undo each other's lock.
// Clears an expired lock only if it is still the one we read.
const clearExpiredLock = (kind, id, expiredLock) =>
  accounts(kind).updateMany({ where: { id, lockedUntil: expiredLock }, data: { failedLoginCount: 0, lockedUntil: null } });

// Locks the account unless an active lock is already in place.
const lockUnlessLocked = (kind, id, lockedUntil, now) =>
  accounts(kind).updateMany({ where: { id, OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] }, data: { lockedUntil } });

// After a correct password: reset the counter unless an active lock appeared meanwhile.
const resetLoginStateUnlessLocked = (kind, id, now) =>
  accounts(kind).updateMany({
    where: { id, OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
    data: { failedLoginCount: 0, lockedUntil: null },
  });

const createToken = (data) => prisma.authToken.create({ data });
const findToken = (tokenHash) => prisma.authToken.findUnique({ where: { tokenHash } });

// Uses the token and activates the customer in one transaction (FR-ACC-02).
// - usedAt: null makes a second, simultaneous use fail instead of activating twice.
// - status: UNCONFIRMED means an old link can never reactivate a deactivated account.
// Returns 'ok', 'used' or 'not_unconfirmed'.
async function useConfirmToken(tokenId, customerId, now) {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.authToken.updateMany({ where: { id: tokenId, usedAt: null }, data: { usedAt: now } });
    if (count === 0) return 'used';
    const activated = await tx.customer.updateMany({ where: { id: customerId, status: 'UNCONFIRMED' }, data: { status: 'ACTIVE' } });
    return activated.count === 1 ? 'ok' : 'not_unconfirmed';
  });
}

// FR-ACC-05: uses the token, saves the new password and ends every session, in one transaction.
// Other unused reset links of the same account are spent too, so only the newest email can ever work.
// Returns 'ok', 'used' or 'deactivated' (nothing is changed unless 'ok').
async function useResetToken(token, passwordHash, now) {
  return prisma.$transaction(async (tx) => {
    const owner = token.staffId ? { staffId: token.staffId } : { customerId: token.customerId };
    const { count } = await tx.authToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: now } });
    if (count === 0) return 'used';
    const table = token.staffId ? tx.staffUser : tx.customer;
    const updated = await table.updateMany({
      where: { id: token.staffId ?? token.customerId, status: { not: 'DEACTIVATED' } },
      data: { passwordHash, sessionsRevokedAt: now, failedLoginCount: 0, lockedUntil: null },
    });
    if (updated.count === 0) throw new DeactivatedDuringReset();
    await tx.authToken.updateMany({
      where: { ...owner, purpose: { in: ['RESET_PASSWORD', 'SET_PASSWORD'] }, usedAt: null },
      data: { usedAt: now },
    });
    return 'ok';
  }).catch((err) => {
    if (err instanceof DeactivatedDuringReset) return 'deactivated';
    throw err;
  });
}
class DeactivatedDuringReset extends Error {}

// ---------- Staff accounts (FR-ACC-06) ----------

const staffFields = { id: true, fullName: true, email: true, role: true, status: true, passwordHash: true, createdAt: true };

const listStaff = () => prisma.staffUser.findMany({ select: staffFields, orderBy: [{ status: 'asc' }, { fullName: 'asc' }] });

const createStaff = (data) => prisma.staffUser.create({ data, select: staffFields });

// Changes a staff account while keeping at least one active administrator.
// The active administrator rows are locked (FOR UPDATE), so two admins demoting each other at the same
// moment cannot both succeed. Returns the updated row, or 'last_admin' when the change is refused.
async function changeStaffKeepingAnAdmin(id, data) {
  return prisma.$transaction(async (tx) => {
    const admins = await tx.$queryRaw`
      SELECT id FROM staff_user WHERE role = 'ADMINISTRATOR' AND status = 'ACTIVE' ORDER BY id FOR UPDATE`;
    const removesAdmin = (data.role && data.role !== 'ADMINISTRATOR') || data.status === 'DEACTIVATED';
    if (removesAdmin && admins.length === 1 && admins[0].id === id) return 'last_admin';
    return tx.staffUser.update({ where: { id }, data, select: staffFields });
  });
}

module.exports = {
  useResetToken,
  listStaff,
  createStaff,
  changeStaffKeepingAnAdmin,
  findStaffByEmail,
  findCustomerByEmail,
  findStaffById,
  findCustomerById,
  createCustomer,
  updateAccount,
  addFailedLogin,
  clearExpiredLock,
  lockUnlessLocked,
  resetLoginStateUnlessLocked,
  createToken,
  findToken,
  useConfirmToken,
};
