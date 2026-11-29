// BR-01 price rule (FR-CAT-04): seasonal price by departure date, best discount by booking date, rounded half-up.
const { computePrice, totalFor } = require('../pricing');

const promo = (type, value, startDate, endDate, name = type) => ({ type, value, startDate, endDate, name });
const summer = promo('SEASONAL_PRICE', '990', '2027-07-01', '2027-08-31', 'Summer');

describe('computePrice (BR-01)', () => {
  test('TC-CAT-04-01: a seasonal price applies by departure date', () => {
    const july = computePrice({ basePrice: '890', departureDate: '2027-07-03', bookingDate: '2027-03-01', promotions: [summer] });
    expect(july).toMatchObject({ pricePerPerson: '990.00', seasonalPrice: '990.00', discountPercent: 0 });
    const sept = computePrice({ basePrice: '890', departureDate: '2027-09-18', bookingDate: '2027-07-01', promotions: [summer] });
    expect(sept).toMatchObject({ pricePerPerson: '890.00', seasonalPrice: null });
    expect(totalFor(july.pricePerPerson, 2)).toBe('1980.00');
  });

  test('the seasonal window includes its first and last day', () => {
    for (const d of ['2027-07-01', '2027-08-31']) {
      expect(computePrice({ basePrice: '890', departureDate: d, bookingDate: '2027-01-01', promotions: [summer] }).pricePerPerson).toBe('990.00');
    }
    expect(computePrice({ basePrice: '890', departureDate: '2027-09-01', bookingDate: '2027-01-01', promotions: [summer] }).pricePerPerson).toBe('890.00');
  });

  test('TC-CAT-04-02: only the largest active discount applies, chosen by booking date', () => {
    const promotions = [promo('DISCOUNT', '10', '2027-02-15', '2027-03-15', 'Spring Sale'), promo('DISCOUNT', '15', '2027-03-01', '2027-03-31', 'Early Bird')];
    const p = computePrice({ basePrice: '650', departureDate: '2027-06-12', bookingDate: '2027-03-01', promotions });
    expect(p).toMatchObject({ pricePerPerson: '552.50', discountPercent: 15, promotionName: 'Early Bird', priceBeforeDiscount: '650.00' });
    expect(totalFor(p.pricePerPerson, 2)).toBe('1105.00');
    // Before Early Bird starts, only Spring Sale is active.
    expect(computePrice({ basePrice: '650', departureDate: '2027-06-12', bookingDate: '2027-02-20', promotions }).pricePerPerson).toBe('585.00');
  });

  test('a discount is taken off the seasonal price', () => {
    const p = computePrice({ basePrice: '890', departureDate: '2027-07-03', bookingDate: '2027-03-05', promotions: [summer, promo('DISCOUNT', '10', '2027-03-01', '2027-03-31')] });
    expect(p.pricePerPerson).toBe('891.00');
  });

  test('cents are rounded half-up, never with floating-point errors', () => {
    // 333.33 * 0.85 = 283.3305 -> 283.33 ; 0.15 * 0.5 = 0.075 -> 0.08
    expect(computePrice({ basePrice: '333.33', departureDate: '2027-01-01', bookingDate: '2027-01-01', promotions: [promo('DISCOUNT', '15', '2027-01-01', '2027-01-01')] }).pricePerPerson).toBe('283.33');
    expect(computePrice({ basePrice: '0.15', departureDate: '2027-01-01', bookingDate: '2027-01-01', promotions: [promo('DISCOUNT', '50', '2027-01-01', '2027-01-01')] }).pricePerPerson).toBe('0.08');
    expect(totalFor('0.10', 3)).toBe('0.30');
  });

  test('Date objects from DATE columns work the same as strings', () => {
    const p = computePrice({
      basePrice: '890',
      departureDate: new Date('2027-07-03T00:00:00Z'),
      bookingDate: '2027-03-01',
      promotions: [{ ...summer, startDate: new Date('2027-07-01T00:00:00Z'), endDate: new Date('2027-08-31T00:00:00Z') }],
    });
    expect(p.pricePerPerson).toBe('990.00');
  });
});
