// Catalog schemas (M2), used by the server routes and the admin forms.
// Rules that need the clock (a departure date in the future) are checked again by the server.
const { z } = require('zod');

// 'YYYY-MM-DD', a real calendar date. Dates are stored as DATE, so there is no time zone involved.
const isoDate = (required) =>
  z
    .string({ required_error: required })
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, required)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), required);

// Money as a string with at most 2 decimals ("540" or "540.00"), never a float. Prisma stores Decimal(10,2).
const MONEY = /^\d{1,8}(\.\d{1,2})?$/;
const money = (positiveMsg) =>
  z.preprocess(
    (v) => (typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : v),
    z
      .string({ required_error: positiveMsg, invalid_type_error: positiveMsg })
      .regex(MONEY, positiveMsg)
      .refine((v) => !MONEY.test(v) || Number(v) > 0, positiveMsg), // one message, not two
  );

const text = (msg, max) => z.string({ required_error: msg }).trim().min(1, msg).max(max);
const id = (msg) => z.coerce.number({ invalid_type_error: msg }).int(msg).positive(msg);
const someField = (schema, msg) => schema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), msg);

// FR-CAT-01
const destination = z.object({
  name: text('Name is required.', 120),
  country: text('Country is required.', 80),
  description: text('Description is required.', 2000),
});

// FR-CAT-02
const packageFields = z.object({
  destinationId: id('Choose a destination.'),
  title: text('Title is required.', 160),
  description: text('Description is required.', 4000),
  durationDays: z.coerce
    .number({ invalid_type_error: 'Duration must be at least 1 day.' })
    .int('Duration must be a whole number of days.')
    .min(1, 'Duration must be at least 1 day.')
    .max(60, 'Duration can be at most 60 days.'),
  pricePerPerson: money('Price must be greater than 0.'),
  includedServices: text('List the included services.', 1000),
});

// FR-CAT-03. "In the future" is checked by the server against the staging clock.
const RETURN_AFTER = 'The return date must be after the departure date.';
const places = z.coerce
  .number({ invalid_type_error: 'Places must be at least 1.' })
  .int('Places must be a whole number.')
  .min(1, 'Places must be at least 1.')
  .max(500, 'Places can be at most 500.');
const departure = z
  .object({ departureDate: isoDate('Enter the departure date.'), returnDate: isoDate('Enter the return date.'), totalPlaces: places })
  .refine((v) => v.returnDate > v.departureDate, { message: RETURN_AFTER, path: ['returnDate'] });
const departureUpdate = z
  .object({
    departureDate: isoDate('Enter the departure date.').optional(),
    returnDate: isoDate('Enter the return date.').optional(),
    totalPlaces: places.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Change a date or the places, then save.');

// FR-CAT-04 (BR-01). SEASONAL_PRICE: value is the price per person. DISCOUNT: value is a percentage.
const PROMOTION_TYPES = ['SEASONAL_PRICE', 'DISCOUNT'];
const promotion = z
  .object({
    name: text('Name is required.', 80),
    type: z.enum(PROMOTION_TYPES, { errorMap: () => ({ message: 'Choose Seasonal price or Discount.' }) }),
    value: money('Enter a value greater than 0.'),
    startDate: isoDate('Enter the start date.'),
    endDate: isoDate('Enter the end date.'),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'The end date must be on or after the start date.', path: ['endDate'] })
  .refine((v) => v.type !== 'DISCOUNT' || (Number(v.value) >= 1 && Number(v.value) <= 100), {
    message: 'A discount must be between 1 and 100%.',
    path: ['value'],
  });

module.exports = {
  destinationSchema: destination,
  destinationUpdateSchema: someField(destination, 'Change a field, then save.'),
  packageSchema: packageFields,
  packageUpdateSchema: someField(packageFields, 'Change a field, then save.'),
  departureSchema: departure,
  departureUpdateSchema: departureUpdate,
  promotionSchema: promotion,
  PROMOTION_TYPES,
  RETURN_AFTER,
  isoDateSchema: isoDate,
  moneySchema: money,
};
