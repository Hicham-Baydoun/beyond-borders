// M3 Search routes. Mounted under /api/v1. Public: visitors search without logging in (FR-SRC-01).
const express = require('express');
const { z } = require('zod');
const { isoDateSchema, MAX_TRAVELERS } = require('@bb/shared');
const { publicRoute } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();

const blankToUndefined = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema);
const searchQuery = z
  .object({
    destination: blankToUndefined(z.string().trim().max(80).optional()),
    from: blankToUndefined(isoDateSchema('Enter the earliest departure date as YYYY-MM-DD.').optional()),
    to: blankToUndefined(isoDateSchema('Enter the latest departure date as YYYY-MM-DD.').optional()),
    // The home page's boarding pass sends one date: departures on or after it.
    date: blankToUndefined(isoDateSchema('Enter the date as YYYY-MM-DD.').optional()),
    maxPrice: blankToUndefined(z.coerce.number({ invalid_type_error: 'Enter the budget as a number.' }).positive('The budget must be more than 0.').optional()),
    travelers: blankToUndefined(
      z.coerce
        .number({ invalid_type_error: 'Choose the number of travelers.' })
        .int()
        .min(1, 'Choose at least 1 traveler.')
        .max(MAX_TRAVELERS, `A booking can have at most ${MAX_TRAVELERS} travelers.`)
        .default(1),
    ),
  })
  .transform(({ date, ...q }) => ({ ...q, from: q.from ?? date, travelers: q.travelers ?? 1 }))
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'The earliest date must be before the latest date.', path: ['to'] });

router.get('/search', publicRoute, validate({ query: searchQuery }), controller.search);
router.get('/packages/:id', publicRoute, validate.id, controller.packageDetails);
router.get('/departures/:id', publicRoute, validate.id, controller.departureDetails);

module.exports = router;
