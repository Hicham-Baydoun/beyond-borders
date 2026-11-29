# M1 Accounts and Access

**Purpose:** Registration and email confirmation, login and lockout, sessions, password reset, roles, staff accounts, branches.

**Requirements:** FR-ACC-01 to FR-ACC-06

**API resources:** /auth, /staff, /branches

**Tables:** customer, staff_user, branch, auth_token

## Roles and branches

| Role | Branch | Can do |
| --- | --- | --- |
| SUPER_ADMIN | none (head office) | Everything an administrator can, in every branch. Opens and closes branches, manages every staff account. |
| ADMINISTRATOR | one | Administration pages. Staff: only the travel agents of their own branch. |
| AGENT | one | Front desk. |

Routes keep using `requireRole(Roles.ADMINISTRATOR)`: a super admin passes it too. Use `requireRole(Roles.SUPER_ADMIN)`
for head-office-only functions.

**Showing branch data (bookings, payments, reports):** never filter by hand. Ask M1:

```js
const accounts = require('../m01-accounts/service');
const branchId = accounts.branchScope(req.user); // null = every branch (super admin)
const where = branchId === null ? {} : { branchId };
```

`req.user` carries `branchId` and `branchName` (null for customers and super admins).

**First super admin:** the migration puts existing staff in a "Head office" branch and promotes nobody.
After deploy, the project owner runs `npm run make-super-admin -w server -- <email> "<Full Name>"` once
(it creates the account if needed; set the password with "Forgot password?").

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.
