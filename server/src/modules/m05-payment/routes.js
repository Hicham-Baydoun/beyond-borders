// M5 Payment routes. Mounted under /api/v1.
const express = require('express');
const { z } = require('zod');
const { bookingReferenceSchema, officePaymentSchema, refundCompleteSchema } = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const staff = requireRole(Roles.AGENT, Roles.ADMINISTRATOR);

// FR-PAY-01: the customer pays their own booking on Stripe's page.
router.post('/payments/checkout', requireRole(Roles.CUSTOMER), validate({ body: z.object({ reference: bookingReferenceSchema }) }), controller.checkout);

// FR-PAY-03: called by Stripe. No session and no role: the Stripe signature is the authentication.
router.post('/payments/webhook', publicRoute, controller.webhook);

// FR-PAY-04: an agent records a cash or bank-transfer payment. Customers get 403.
router.post('/payments/office', staff, validate({ body: officePaymentSchema }), controller.recordOffice);

// FR-PAY-06: the agents' refund to-do list, and recording a cash or transfer refund as paid.
router.get('/payments/refunds', staff, validate({ query: z.object({ status: z.enum(['PENDING', 'COMPLETED']).optional() }) }), controller.listRefunds);
router.post('/payments/refunds/:id/complete', staff, validate.id, validate({ body: refundCompleteSchema }), controller.completeRefund);

module.exports = router;
