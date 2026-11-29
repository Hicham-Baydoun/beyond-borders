// BR-01, the price rule (FR-CAT-04). A pure function, so it is easy to unit-test and reuse.
//
// - The price per person is the package's normal price, or its seasonal price if one covers the DEPARTURE date.
// - A discount active on the day of BOOKING lowers that price by its percentage.
// - If several discounts are active, only the largest applies.
// - Money is Prisma Decimal, rounded half-up to cents; never floats.
const { Prisma } = require('@prisma/client');

const D = Prisma.Decimal;
const day = (d) => (typeof d === 'string' ? d : d.toISOString().slice(0, 10)); // DATE columns arrive at UTC midnight
const covers = (p, date) => day(p.startDate) <= date && date <= day(p.endDate);

// promotions: rows of the package's promotion table. departureDate / bookingDate: 'YYYY-MM-DD' or Date.
function computePrice({ basePrice, departureDate, bookingDate, promotions = [] }) {
  const dep = day(departureDate);
  const booked = day(bookingDate);
  const seasonal = promotions.find((p) => p.type === 'SEASONAL_PRICE' && covers(p, dep));
  const best = promotions
    .filter((p) => p.type === 'DISCOUNT' && covers(p, booked))
    .reduce((top, p) => (top && new D(top.value).gte(p.value) ? top : p), null);

  const beforeDiscount = new D(seasonal ? seasonal.value : basePrice);
  const percent = best ? new D(best.value) : new D(0);
  const pricePerPerson = beforeDiscount.times(new D(100).minus(percent)).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP);

  return {
    basePrice: new D(basePrice).toFixed(2),
    seasonalPrice: seasonal ? beforeDiscount.toFixed(2) : null,
    discountPercent: percent.toNumber(),
    promotionName: best?.name ?? null,
    priceBeforeDiscount: beforeDiscount.toFixed(2), // shown crossed out when a discount applies
    pricePerPerson: pricePerPerson.toFixed(2),
  };
}

// Total for n travelers, frozen on the booking (BR-01).
const totalFor = (pricePerPerson, travelers) => new D(pricePerPerson).times(travelers).toFixed(2);

module.exports = { computePrice, totalFor, day };
