// M3 Search: read-only SQL. M3 has no tables of its own (SRS Section 5.4).
const prisma = require('../../lib/prisma');

const MAX_RESULTS = 200;
const likeTerm = (s) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; // a typed % or _ is a letter, not a wildcard

// Bookable departures: OPEN, leaving after `today`, package and destination ACTIVE, matching the filters.
// Places left and prices are added by the service (M4 and M2 own those rules).
// term matches the destination name or country, or the package title.
function candidates({ today, term, from, to }) {
  const like = term ? likeTerm(term) : null;
  return prisma.$queryRaw`
    SELECT d.id AS "departureId", d."departureDate", d."returnDate",
           p.id AS "packageId", p.title, p."durationDays",
           dest.name AS destination, dest.country,
           (SELECT MIN(ph.id) FROM photo ph WHERE ph."destinationId" = dest.id) AS "photoId"
    FROM departure d
    JOIN package p ON p.id = d."packageId"
    JOIN destination dest ON dest.id = p."destinationId"
    WHERE d.status = 'OPEN' AND d."departureDate" > ${today}::date
      AND p.status = 'ACTIVE' AND dest.status = 'ACTIVE'
      AND (${like}::text IS NULL OR dest.name ILIKE ${like} OR dest.country ILIKE ${like} OR p.title ILIKE ${like})
      AND (${from}::date IS NULL OR d."departureDate" >= ${from}::date)
      AND (${to}::date IS NULL OR d."departureDate" <= ${to}::date)
    ORDER BY d."departureDate", p.title
    LIMIT ${MAX_RESULTS}`;
}

module.exports = { candidates };
