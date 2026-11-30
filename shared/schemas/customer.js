// Customer record schemas (M7), used by the server routes and the agent's customer form.
// Same name, email and phone rules as public registration (FR-ACC-01); no password: the customer
// chooses one through the emailed link (FR-CUS-01).
const { z } = require('zod');
const { registerSchema } = require('./auth');

const customerCreate = registerSchema.pick({ fullName: true, email: true, phone: true });

const customerUpdate = customerCreate
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Change the name, email or phone, then save.');

// FR-CUS-02: name, email or phone, as typed.
const customerSearch = z.object({
  search: z.string().trim().max(120).optional().default(''),
});

module.exports = {
  customerCreateSchema: customerCreate,
  customerUpdateSchema: customerUpdate,
  customerSearchSchema: customerSearch,
};
