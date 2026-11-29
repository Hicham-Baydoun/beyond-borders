// M5 Payment routes. Mounted under /api/v1.
const express = require('express');
const { z } = require('zod');
const { bookingReferenceSchema } = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();

// FR-PAY-01: the customer pays their own booking on Stripe's page.
router.post('/payments/checkout', requireRole(Roles.CUSTOMER), validate({ body: z.object({ reference: bookingReferenceSchema }) }), controller.checkout);

// FR-PAY-03: called by Stripe. No session and no role: the Stripe signature is the authentication.
router.post('/payments/webhook', publicRoute, controller.webhook);

module.exports = router;
