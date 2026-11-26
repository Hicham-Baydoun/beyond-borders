// M1 request schemas. The definitions live in the shared package so the client forms use the same rules.
const { z } = require('zod');
const {
  registerSchema,
  loginSchema,
  tokenSchema,
  emailOnlySchema,
  resetPasswordSchema,
  staffCreateSchema,
  staffUpdateSchema,
} = require('@bb/shared');

module.exports = {
  register: registerSchema,
  login: loginSchema,
  token: tokenSchema,
  resend: emailOnlySchema,
  resetPassword: resetPasswordSchema,
  staffCreate: staffCreateSchema,
  staffUpdate: staffUpdateSchema,
  idParam: z.object({ id: z.coerce.number().int().positive() }),
};
