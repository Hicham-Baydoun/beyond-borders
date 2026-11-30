// FR-BKG-06, BR-05: how much a cancelled booking gets back. A pure function, unit-tested at the 30/29/15/14-day edges.
//
// - daysBefore = departure date minus today (agency calendar days).
// - The rule whose [minDaysBefore, maxDaysBefore] range holds daysBefore gives the percentage (Table 20:
//   30+ days 90%, 15-29 days 50%, under 15 days 0%).
// - The percentage applies to the amount actually paid (completed payments minus completed refunds).
// - Money is Prisma Decimal, rounded half-up to cents.
const { Prisma } = require('@prisma/client');

const D = Prisma.Decimal;
const DAY_MS = 86_400_000;

const daysBetween = (fromIso, toIso) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);

const ruleFor = (rules, daysBefore) =>
  rules.find((r) => daysBefore >= r.minDaysBefore && (r.maxDaysBefore === null || r.maxDaysBefore === undefined || daysBefore <= r.maxDaysBefore));

// amountPaid: Decimal | string | number. departureDate, today: 'YYYY-MM-DD'.
// Returns { amountPaid, daysBefore, percent, refundAmount } with money as 2-decimal strings.
function calculateRefund({ amountPaid, departureDate, today, rules }) {
  const paid = new D(amountPaid);
  const daysBefore = daysBetween(today, departureDate);
  const percent = ruleFor(rules, daysBefore)?.refundPercent ?? 0;
  const refundAmount = paid.times(percent).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP);
  return { amountPaid: paid.toFixed(2), daysBefore, percent, refundAmount: refundAmount.toFixed(2) };
}

module.exports = { calculateRefund, daysBetween };
