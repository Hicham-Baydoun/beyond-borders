// M1 Accounts and Access: database access through Prisma. Only this module's tables
// (customer, staff_user, branch, auth_token).
const prisma = require('../../lib/prisma');

// Staff always come with their branch, so the session knows which branch's data they may see.
const withBranch = { branch: { select: { id: true, name: true, active: true } } };
const findStaffByEmail = (email) => prisma.staffUser.findUnique({ where: { email }, include: withBranch });
const findCustomerByEmail = (email) => prisma.customer.findUnique({ where: { email } });
const findStaffById = (id) => prisma.staffUser.findUnique({ where: { id }, include: withBranch });
const findCustomerById = (id) => prisma.customer.findUnique({ where: { id } });

// For the session guard, which runs on every API request: one query with a join, only the fields it needs.
async function findStaffForSession(id) {
  const [row] = await prisma.$queryRaw`
    SELECT s.id, s."fullName", s.email, s.role::text AS role, s.status::text AS status, s."branchId",
           s."sessionsRevokedAt", b.name AS "branchName"
    FROM staff_user s LEFT JOIN branch b ON b.id = s."branchId"
    WHERE s.id = ${id}`;
  if (!row) return null;
  const { branchName, ...staff } = row;
  return { ...staff, branch: branchName ? { name: branchName } : null };
}

const createCustomer = (data) => prisma.customer.create({ data });

// ---------- Customer records for staff (FR-CUS-01, FR-CUS-02) ----------

const customerFields = { id: true, fullName: true, email: true, phone: true, status: true, passwordHash: true, createdAt: true, createdByStaff: { select: { fullName: true } } };

const findCustomerRecord = (id) => prisma.customer.findUnique({ where: { id }, select: customerFields });
const findCustomersByIds = (ids) => prisma.customer.findMany({ where: { id: { in: ids } }, select: customerFields });
const updateCustomer = (id, data) => prisma.customer.update({ where: { id }, data, select: customerFields });

// Prisma's `contains` becomes LIKE '%term%' without escaping, so a typed % or _ would match everyone.
// Escaped here, they are letters, like in package search (m03-search/repository.js).
const literal = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Name or email: case-insensitive partial match. digits: the term's digits when there are at least 6 (phone).
const searchCustomers = ({ term, digits, take = 20 }) =>
  prisma.customer.findMany({
    where: {
      OR: [
        { fullName: { contains: literal(term), mode: 'insensitive' } },
        { email: { contains: literal(term), mode: 'insensitive' } },
        ...(digits ? [{ phoneDigits: { contains: digits } }] : []),
      ],
    },
    select: customerFields,
    orderBy: { fullName: 'asc' },
    take,
  });

const recentCustomers = (take = 20) => prisma.customer.findMany({ select: customerFields, orderBy: { createdAt: 'desc' }, take });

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

const staffFields = {
  id: true,
  fullName: true,
  email: true,
  role: true,
  status: true,
  passwordHash: true,
  createdAt: true,
  branchId: true,
  branch: { select: { id: true, name: true } },
};

// where: {} for every branch, or { branchId } for one.
const listStaff = (where = {}) =>
  prisma.staffUser.findMany({ where, select: staffFields, orderBy: [{ status: 'asc' }, { fullName: 'asc' }] });

// Inside a staff change: the branch must exist and be active. FOR SHARE makes a branch deactivation
// that runs at the same moment wait, so nobody is moved into a branch while it closes.
class BranchClosed extends Error {}
async function lockOpenBranch(tx, branchId) {
  if (!branchId) return;
  const rows = await tx.$queryRaw`SELECT active FROM branch WHERE id = ${branchId} FOR SHARE`;
  if (!rows.length || !rows[0].active) throw new BranchClosed();
}
const branchClosed = (err) => {
  if (err instanceof BranchClosed) return 'branch_closed';
  throw err;
};

// Returns the new row, or 'branch_closed'.
const createStaff = (data) =>
  prisma
    .$transaction(async (tx) => {
      await lockOpenBranch(tx, data.branchId);
      return tx.staffUser.create({ data, select: staffFields });
    })
    .catch(branchClosed);

// Changes a staff account while keeping at least one active super admin.
// The active super admin rows are locked (FOR UPDATE), so two super admins demoting each other at the same
// moment cannot both succeed. Returns the updated row, 'last_super_admin' or 'branch_closed'.
async function changeStaffKeepingASuperAdmin(id, data) {
  return prisma
    .$transaction(async (tx) => {
      const supers = await tx.$queryRaw`
        SELECT id FROM staff_user WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' ORDER BY id FOR UPDATE`;
      const removesSuper = (data.role && data.role !== 'SUPER_ADMIN') || data.status === 'DEACTIVATED';
      if (removesSuper && supers.length === 1 && supers[0].id === id) return 'last_super_admin';
      await lockOpenBranch(tx, data.branchId);
      return tx.staffUser.update({ where: { id }, data, select: staffFields });
    })
    .catch(branchClosed);
}

// A super admin sets a staff member's password: save the hash, end every session, clear a lockout, and spend
// any unused reset or invitation link, in one transaction. Returns the row, or null when not active.
async function setStaffPassword(id, passwordHash, now) {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.staffUser.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { passwordHash, sessionsRevokedAt: now, failedLoginCount: 0, lockedUntil: null },
    });
    if (count === 0) return null;
    await tx.authToken.updateMany({ where: { staffId: id, purpose: { in: ['RESET_PASSWORD', 'SET_PASSWORD'] }, usedAt: null }, data: { usedAt: now } });
    return tx.staffUser.findUnique({ where: { id }, select: staffFields });
  });
}

// ---------- Branches ----------

const branchFields = {
  id: true,
  name: true,
  city: true,
  active: true,
  createdAt: true,
  _count: { select: { staff: { where: { status: 'ACTIVE' } } } },
};

// where: {} for every branch, or { id } for one administrator's own branch.
const listBranches = (where = {}) =>
  prisma.branch.findMany({ where, select: branchFields, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
const findBranch = (id) => prisma.branch.findUnique({ where: { id }, select: branchFields });
const createBranch = (data) => prisma.branch.create({ data, select: branchFields });
const updateBranch = (id, data) => prisma.branch.update({ where: { id }, data, select: branchFields });

// Active staff per branch and role, and how many of them have not set a password yet (invitation pending).
// Rows: { branchId, role, total, invited }.
const activeStaffCounts = () => prisma.$queryRaw`
  SELECT "branchId", role::text AS role, COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE "passwordHash" IS NULL)::int AS invited
  FROM staff_user WHERE status = 'ACTIVE'
  GROUP BY "branchId", role`;

// Closes a branch only if nobody active works there. The branch row is locked first, so a staff member
// cannot be moved in while it closes (see lockOpenBranch). Returns the row, or { activeStaff } when people still work there.
async function deactivateBranchIfEmpty(id) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM branch WHERE id = ${id} FOR UPDATE`;
    const activeStaff = await tx.staffUser.count({ where: { branchId: id, status: 'ACTIVE' } });
    if (activeStaff > 0) return { activeStaff };
    return tx.branch.update({ where: { id }, data: { active: false }, select: branchFields });
  });
}

module.exports = {
  useResetToken,
  listStaff,
  createStaff,
  changeStaffKeepingASuperAdmin,
  setStaffPassword,
  listBranches,
  findBranch,
  createBranch,
  updateBranch,
  deactivateBranchIfEmpty,
  activeStaffCounts,
  findStaffByEmail,
  findCustomerByEmail,
  findStaffById,
  findStaffForSession,
  findCustomerById,
  createCustomer,
  findCustomerRecord,
  findCustomersByIds,
  updateCustomer,
  searchCustomers,
  recentCustomers,
  updateAccount,
  addFailedLogin,
  clearExpiredLock,
  lockUnlessLocked,
  resetLoginStateUnlessLocked,
  createToken,
  findToken,
  useConfirmToken,
};
