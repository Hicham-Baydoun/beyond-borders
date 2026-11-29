// M10 Reports: database access. M10 has no tables of its own; it only reads, with read-only SQL.
const prisma = require('../../lib/prisma');

// Money taken in and paid back between two agency dates (inclusive), counted in the agency's time zone.
// from / to: 'YYYY-MM-DD'. Pending and expired bookings have no payments, so they are left out naturally.
async function moneyBetween(from, to, timeZone) {
  const [row] = await prisma.$queryRaw`
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE type = 'PAYMENT'), 0)::text AS sales,
      COALESCE(SUM(amount) FILTER (WHERE type = 'REFUND' AND "refundStatus" = 'COMPLETED'), 0)::text AS refunds,
      COUNT(DISTINCT "bookingId") FILTER (WHERE type = 'PAYMENT')::int AS "paidBookings"
    FROM payment
    WHERE ("paidOn" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date BETWEEN ${from}::date AND ${to}::date`;
  return row;
}

// Open departures leaving in the next `days` days, from the agency's today.
async function departuresSoon(today, days) {
  const [row] = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS count FROM departure
    WHERE status = 'OPEN' AND "departureDate" BETWEEN ${today}::date AND ${today}::date + ${days}::int`;
  return row.count;
}

module.exports = { moneyBetween, departuresSoon };
