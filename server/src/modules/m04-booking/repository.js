// M4 Booking: database access. This module's tables are booking and traveler.
// It also reads (never writes) the departure row, to lock it while places are counted (FR-BKG-03, SRS Table 11).
const prisma = require('../../lib/prisma');

// FR-SRC-04: places left = total places - travelers on CONFIRMED bookings and on PENDING bookings whose hold
// has not ended. A hold that has run out frees its places at once, even before the expiry job marks it EXPIRED.
// One grouped query for any number of departures. `db` is prisma or a transaction.
// Prisma stores DateTime as UTC in "timestamp without time zone" columns, so `now` is turned into UTC wall
// time before comparing; otherwise a database whose session time zone isn't UTC shifts every hold.
async function placesLeft(ids, now, db = prisma) {
  if (!ids.length) return new Map();
  const rows = await db.$queryRaw`
    SELECT d.id, (d."totalPlaces" - COALESCE(t.taken, 0))::int AS "left"
    FROM departure d
    LEFT JOIN (
      SELECT b."departureId", COUNT(tr.id)::int AS taken
      FROM booking b JOIN traveler tr ON tr."bookingId" = b.id
      WHERE b."departureId" = ANY(${ids}::int[])
        AND (b.status = 'CONFIRMED' OR (b.status = 'PENDING' AND b."holdUntil" > (${now}::timestamptz AT TIME ZONE 'UTC')))
      GROUP BY b."departureId"
    ) t ON t."departureId" = d.id
    WHERE d.id = ANY(${ids}::int[])`;
  return new Map(rows.map((r) => [r.id, r.left]));
}

// FR-BKG-03 step 1: the row lock. A second booking for the same departure waits here until the first commits.
async function lockDeparture(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id FROM departure WHERE id = ${id} FOR UPDATE`;
  return row ?? null;
}

const createBooking = (tx, data, travelers) =>
  tx.booking.create({ data: { ...data, travelers: { create: travelers } }, include: { travelers: true } });

const findByReference = (reference) => prisma.booking.findUnique({ where: { reference }, include: { travelers: { orderBy: { id: 'asc' } } } });

// Locks one booking for a status change made together with another module's write (M5 payment).
async function lockByReference(tx, reference) {
  const [row] = await tx.$queryRaw`SELECT id FROM booking WHERE reference = ${reference} FOR UPDATE`;
  return row ? tx.booking.findUnique({ where: { id: row.id } }) : null;
}

// FR-BKG-10: the only write to booking.status. It changes the row only if it still has the status we read,
// so two changes at the same moment can't both win. Returns true when the row changed.
async function changeStatus(tx, id, from, to, extra = {}) {
  const { count } = await tx.booking.updateMany({ where: { id, status: from }, data: { status: to, ...extra } });
  return count === 1;
}

const setCheckoutSession = (id, checkoutSessionId) => prisma.booking.update({ where: { id }, data: { checkoutSessionId } });

module.exports = { placesLeft, lockDeparture, createBooking, findByReference, lockByReference, changeStatus, setCheckoutSession };
