// Account schemas (M1), used by the server routes and the client forms.
// Unknown fields are stripped, so a visitor can never send `role` (TC-ACC-01-04).
const { z } = require('zod');

const email = z
  .string({ required_error: 'Enter your email address.' })
  .trim()
  .toLowerCase()
  .email('Enter a valid email address, for example name@example.com.');

// FR-ACC-01: at least 8 characters, with at least one letter and one digit.
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
const newPassword = z
  .string({ required_error: 'Choose a password.' })
  .max(128, 'Use a password of at most 128 characters.')
  .regex(PASSWORD_RULE, 'Use at least 8 characters, with at least one letter and one digit.');

const register = z.object({
  fullName: z.string({ required_error: 'Enter your full name.' }).trim().min(2, 'Enter your full name.').max(120),
  email,
  phone: z
    .string({ required_error: 'Enter your phone number.' })
    .trim()
    .regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number, for example +961 70 123 456.')
    .refine((v) => v.replace(/\D/g, '').length >= 7, 'Enter a phone number with at least 7 digits, for example +961 70 123 456.'),
  password: newPassword,
});

const login = z.object({
  email,
  password: z.string({ required_error: 'Enter your password.' }).min(1, 'Enter your password.').max(128),
});

const token = z.object({ token: z.string().min(10).max(200) });

const resend = z.object({ email });

// FR-ACC-05 (and the set-password link for new staff, FR-ACC-06). The client form adds a "repeat" field.
const resetPassword = z.object({ token: z.string().min(10).max(200), newPassword });
// A super admin sets a staff member's password (the client form adds a repeat field).
const staffSetPassword = z.object({ newPassword });

// FR-ACC-06: staff accounts. Only staff roles; customers register themselves or are created by agents (M7).
// SUPER_ADMIN works for head office and sees every branch; agents and administrators belong to one branch.
const staffRole = z.enum(['AGENT', 'ADMINISTRATOR', 'SUPER_ADMIN'], {
  errorMap: () => ({ message: 'Choose Travel agent, Branch administrator or Super admin.' }),
});
const fullName = z.string({ required_error: 'Enter the full name.' }).trim().min(2, 'Enter the full name.').max(120);
// A <select> sends '' for 'no branch'; the API also accepts null or a number.
const branchId = z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v === null ? null : Number(v)),
  z.number({ invalid_type_error: 'Choose a branch.' }).int('Choose a branch.').positive('Choose a branch.').nullable().optional(),
);
const NEEDS_BRANCH = 'Choose the branch this person works in.';
const needsBranch = (v) => v.role === 'SUPER_ADMIN' || v.role === undefined || Boolean(v.branchId);

// Branch administrators create agents for their own branch, so their form has no branch field.
// The server fills it in and checks every rule again.
const staffCreate = z.object({ fullName, email, role: staffRole, branchId });
// The super admin's form: a branch is required except for another super admin.
const staffCreateWithBranch = staffCreate.refine(needsBranch, { message: NEEDS_BRANCH, path: ['branchId'] });
const staffUpdate = z
  .object({ fullName: fullName.optional(), role: staffRole.optional(), branchId })
  .refine((v) => v.fullName !== undefined || v.role !== undefined || v.branchId !== undefined, 'Change the name, role or branch, then save.');
const staffUpdateWithBranch = staffUpdate.refine(needsBranch, { message: NEEDS_BRANCH, path: ['branchId'] });

// Branches (offices) of the agency, managed by the super admin.
const branchName = z.string({ required_error: 'Enter the branch name.' }).trim().min(2, 'Enter the branch name, for example Beirut - Hamra.').max(80, 'Use at most 80 characters.');
const city = z.string({ required_error: 'Enter the city.' }).trim().min(2, 'Enter the city.').max(80, 'Use at most 80 characters.');
const branchCreate = z.object({ name: branchName, city });
const branchUpdate = z
  .object({ name: branchName.optional(), city: city.optional() })
  .refine((v) => v.name !== undefined || v.city !== undefined, 'Change the name or the city, then save.');

module.exports = {
  registerSchema: register,
  loginSchema: login,
  tokenSchema: token,
  emailOnlySchema: resend,
  resetPasswordSchema: resetPassword,
  staffSetPasswordSchema: staffSetPassword,
  staffCreateSchema: staffCreate,
  staffUpdateSchema: staffUpdate,
  staffCreateWithBranchSchema: staffCreateWithBranch,
  staffUpdateWithBranchSchema: staffUpdateWithBranch,
  branchCreateSchema: branchCreate,
  branchUpdateSchema: branchUpdate,
  NEEDS_BRANCH,
  newPassword,
  PASSWORD_RULE,
  PASSWORD_HINT: 'At least 8 characters, with at least one letter and one digit.',
};
