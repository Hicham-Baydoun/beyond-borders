// M1 request schemas. The definitions live in the shared package so the client forms use the same rules.
const { z } = require('zod');
const {
  registerSchema,
  loginSchema,
  tokenSchema,
  emailOnlySchema,
  resetPasswordSchema,
  staffSetPasswordSchema,
  staffCreateSchema,
  staffUpdateSchema,
  branchCreateSchema,
  branchUpdateSchema,
} = require('@bb/shared');

module.exports = {
  register: registerSchema,
  login: loginSchema,
  token: tokenSchema,
  resend: emailOnlySchema,
  resetPassword: resetPasswordSchema,
  staffSetPassword: staffSetPasswordSchema,
  staffCreate: staffCreateSchema,
  staffUpdate: staffUpdateSchema,
  staffListQuery: z.object({ branchId: z.coerce.number().int().positive().optional() }),
  branchCreate: branchCreateSchema,
  branchUpdate: branchUpdateSchema,
};
