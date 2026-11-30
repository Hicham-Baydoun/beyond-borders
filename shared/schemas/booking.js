// Booking schemas (M4), used by the server routes and the booking form.
// Rules that need the clock or the departure (date of birth not in the future, passport valid until the
// return date, places left) are checked by the server.
const { z } = require('zod');
const { isoDateSchema } = require('./catalog');

const MAX_TRAVELERS = 9;
const TRAVELER_COUNT = `A booking must have between 1 and ${MAX_TRAVELERS} travelers.`;

// Stored upper-case without spaces (lib/passport.js does the same), 5 to 20 letters or digits.
const passportNo = z.preprocess(
  (v) => (typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : v),
  z
    .string({ required_error: 'Passport number is required.' })
    .min(1, 'Passport number is required.')
    .regex(/^[A-Z0-9]{5,20}$/, 'Enter the passport number: 5 to 20 letters or digits.'),
);

const traveler = z.object({
  fullName: z.string({ required_error: 'Full name is required.' }).trim().min(2, 'Full name is required.').max(120),
  dateOfBirth: isoDateSchema('Date of birth is required.'),
  passportNo,
  passportExpiry: isoDateSchema('Passport expiry date is required.'),
});

// FR-BKG-01
const bookingCreate = z.object({
  departureId: z.coerce.number({ invalid_type_error: 'Choose a departure.' }).int().positive('Choose a departure.'),
  travelers: z.array(traveler, { required_error: TRAVELER_COUNT }).min(1, TRAVELER_COUNT).max(MAX_TRAVELERS, TRAVELER_COUNT),
});

// FR-BKG-07: an agent books for a customer they chose. Same checks as online.
const agentBookingCreate = bookingCreate.extend({
  customerId: z.coerce.number({ invalid_type_error: 'Choose the customer.' }).int().positive('Choose the customer.'),
});

// FR-BKG-05: the same travelers (by id) with corrected details. The count can't change.
const travelerChange = z.object({
  travelers: z
    .array(traveler.extend({ id: z.coerce.number().int().positive() }), { required_error: TRAVELER_COUNT })
    .min(1, TRAVELER_COUNT)
    .max(MAX_TRAVELERS, TRAVELER_COUNT),
});

// FR-BKG-06: the reason is kept on the booking and on the refund record (FR-PAY-06).
const CANCEL_REASON = 'Write a short reason for the cancellation, for example "Change of plans".';
const bookingCancel = z.object({
  reason: z.string({ required_error: CANCEL_REASON }).trim().min(3, CANCEL_REASON).max(300, 'Keep the reason under 300 characters.'),
});

// FR-BKG-04: 6 characters, from an alphabet without 0/O and 1/I/L.
const reference = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits, for example K7P2QX.');

module.exports = {
  travelerSchema: traveler,
  bookingCreateSchema: bookingCreate,
  agentBookingCreateSchema: agentBookingCreate,
  travelerChangeSchema: travelerChange,
  bookingCancelSchema: bookingCancel,
  bookingReferenceSchema: reference,
  MAX_TRAVELERS,
  TRAVELER_COUNT,
};
