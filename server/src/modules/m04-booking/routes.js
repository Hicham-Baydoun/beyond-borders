// M4 Booking routes. Mounted under /api/v1.
// Bookings are looked up by their 6-character reference, never by the internal id (FR-BKG-04).
// Customers and staff share the routes; the role decides what they may send and see (FR-BKG-07).
const express = require('express');
const { z } = require('zod');
const { agentBookingCreateSchema, bookingCancelSchema, bookingCreateSchema, bookingReferenceSchema, travelerChangeSchema } = require('@bb/shared');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const anyone = requireRole(Roles.CUSTOMER, Roles.AGENT, Roles.ADMINISTRATOR);
const refParam = validate({ params: z.object({ ref: bookingReferenceSchema }) });

// Customers send bookingCreateSchema; staff must also name the customer (agentBookingCreateSchema).
const bookingBody = (req, res, next) =>
  validate({ body: req.user.role === 'CUSTOMER' ? bookingCreateSchema : agentBookingCreateSchema })(req, res, next);

const staffListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'REFUNDED', 'EXPIRED', 'COMPLETED']).optional(),
  customerId: z.coerce.number().int().positive().optional(),
});

// Customers: their own bookings (FR-BKG-05). Staff: every booking, with search and filters.
router.get('/bookings', anyone, validate({ query: staffListQuery }), controller.list);

// FR-BKG-01 online (customer) and FR-BKG-07 agent bookings.
router.post('/bookings', anyone, bookingBody, controller.create);

// The owner, or any staff member.
router.get('/bookings/:ref', anyone, refParam, controller.get);

// FR-BKG-05: corrected traveler details until 7 days before departure.
router.patch('/bookings/:ref/travelers', anyone, refParam, validate({ body: travelerChangeSchema }), controller.changeTravelers);

// FR-BKG-06: what the cancellation would refund, then the cancellation itself.
router.get('/bookings/:ref/refund-quote', anyone, refParam, controller.refundQuote);
router.post('/bookings/:ref/cancel', anyone, refParam, validate({ body: bookingCancelSchema }), controller.cancel);

module.exports = router;
