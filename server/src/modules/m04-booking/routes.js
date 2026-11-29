// M4 Booking routes. Mounted under /api/v1.
// Bookings are looked up by their 6-character reference, never by the internal id (FR-BKG-04).
const express = require('express');
const { z } = require('zod');
const { bookingCreateSchema, bookingReferenceSchema } = require('@bb/shared');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();

// FR-BKG-01: customers book online. Agent bookings are FR-BKG-07.
router.post('/bookings', requireRole(Roles.CUSTOMER), validate({ body: bookingCreateSchema }), controller.create);

// The owner, or any staff member.
router.get(
  '/bookings/:ref',
  requireRole(Roles.CUSTOMER, Roles.AGENT, Roles.ADMINISTRATOR),
  validate({ params: z.object({ ref: bookingReferenceSchema }) }),
  controller.get,
);

module.exports = router;
