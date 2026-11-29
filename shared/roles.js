// The role model, in one place for the server and the client.
// CUSTOMER < AGENT < ADMINISTRATOR (one branch) < SUPER_ADMIN (head office, every branch).
// A super admin can do everything an administrator can, so code asks roleAllows() instead of
// listing SUPER_ADMIN next to ADMINISTRATOR everywhere.

const STAFF_ROLES = ['AGENT', 'ADMINISTRATOR', 'SUPER_ADMIN'];

// Roles that a role also counts as.
const INCLUDES = { SUPER_ADMIN: ['ADMINISTRATOR'] };

// True when `role` is one of `allowed`, directly or through INCLUDES.
const roleAllows = (role, allowed) => allowed.includes(role) || (INCLUDES[role] ?? []).some((r) => allowed.includes(r));

const isStaffRole = (role) => STAFF_ROLES.includes(role);

// The agency's time zone: dates in reports and maintenance windows are agency dates.
// The server can override it with TIME_ZONE; the client always shows agency time.
const AGENCY_TIME_ZONE = 'Asia/Beirut';

module.exports = { STAFF_ROLES, roleAllows, isStaffRole, AGENCY_TIME_ZONE };
