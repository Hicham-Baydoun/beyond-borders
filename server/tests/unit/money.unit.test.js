// Unit tests for money rules: BR-01 price (KAN-29), totals frozen on the booking (KAN-35), the refund policy
// (KAN-40, BR-05) and full payment only (KAN-46, FR-PAY-02). Pure functions, no database.
const { computePrice, totalFor, day } = require('../../src/modules/m02-catalog/pricing');
const { calculateRefund, daysBetween } = require('../../src/modules/m04-booking/refund');
const { DEFAULT_RULES } = require('../../src/modules/m11-admin/service');
const { assertFullAmount } = require('../../src/modules/m05-payment/service');

const seasonal = (value, startDate, endDate) => ({ type: 'SEASONAL_PRICE', name: 'Season', value, startDate, endDate });
const discount = (value, startDate, endDate, name = `${value}% off`) => ({ type: 'DISCOUNT', name, value, startDate, endDate });

describe('computePrice edges (BR-01, KAN-29)', () => {
  const price = (promotions, { departureDate = '2027-07-10', bookingDate = '2027-03-01', basePrice = '650.00' } = {}) =>
    computePrice({ basePrice, departureDate, bookingDate, promotions });

  test('no promotions: the normal price, no discount, nothing crossed out', () => {
    expect(price([])).toEqual({
      basePrice: '650.00',
      seasonalPrice: null,
      discountPercent: 0,
      promotionName: null,
      priceBeforeDiscount: '650.00',
      pricePerPerson: '650.00',
    });
    expect(computePrice({ basePrice: 650, departureDate: '2027-07-10', bookingDate: '2027-03-01' }).pricePerPerson).toBe('650.00');
  });

  test('a seasonal price is chosen by the DEPARTURE date, never by the booking date', () => {
    const summer = [seasonal('800', '2027-07-01', '2027-08-31')];
    expect(price(summer, { departureDate: '2027-06-30' }).pricePerPerson).toBe('650.00');
    expect(price(summer, { departureDate: '2027-07-01', bookingDate: '2027-01-01' }).pricePerPerson).toBe('800.00');
    expect(price(summer, { departureDate: '2027-08-31' }).pricePerPerson).toBe('800.00');
    expect(price(summer, { departureDate: '2027-09-01', bookingDate: '2027-07-15' }).pricePerPerson).toBe('650.00');
  });

  test('a seasonal price may also be LOWER than the normal price (low season)', () => {
    expect(price([seasonal('499.99', '2027-07-01', '2027-07-31')])).toMatchObject({ seasonalPrice: '499.99', pricePerPerson: '499.99' });
  });

  test('a discount is chosen by the BOOKING date, inclusive of its first and last day', () => {
    const spring = [discount('10', '2027-03-01', '2027-03-31')];
    expect(price(spring, { bookingDate: '2027-02-28' }).discountPercent).toBe(0);
    expect(price(spring, { bookingDate: '2027-03-01' }).pricePerPerson).toBe('585.00');
    expect(price(spring, { bookingDate: '2027-03-31' }).pricePerPerson).toBe('585.00');
    expect(price(spring, { bookingDate: '2027-04-01' }).discountPercent).toBe(0);
  });

  test('of several active discounts only the largest applies; a tie keeps the first one', () => {
    const many = [discount('5', '2027-01-01', '2027-12-31', 'Loyal'), discount('15', '2027-03-01', '2027-03-05', 'Flash'), discount('15', '2027-02-01', '2027-04-01', 'Spring')];
    expect(price(many)).toMatchObject({ discountPercent: 15, promotionName: 'Flash', pricePerPerson: '552.50' });
    expect(price(many, { bookingDate: '2027-06-01' })).toMatchObject({ discountPercent: 5, promotionName: 'Loyal' });
  });

  test('a 100% discount gives a free trip, never a negative price', () => {
    expect(price([discount('100', '2027-01-01', '2027-12-31')]).pricePerPerson).toBe('0.00');
  });

  test('fractional discounts and odd prices round half up to the cent', () => {
    expect(price([discount('33.33', '2027-01-01', '2027-12-31')], { basePrice: '100' }).pricePerPerson).toBe('66.67');
    expect(price([discount('12.5', '2027-01-01', '2027-12-31')], { basePrice: '0.05' }).pricePerPerson).toBe('0.04'); // 0.04375
    expect(price([discount('10', '2027-01-01', '2027-12-31')], { basePrice: '0.05' }).pricePerPerson).toBe('0.05'); // 0.045 -> 0.05
  });

  test('a seasonal price and a discount together: the discount is taken off the seasonal price', () => {
    const both = [seasonal('900', '2027-07-01', '2027-07-31'), discount('20', '2027-03-01', '2027-03-31')];
    expect(price(both)).toMatchObject({ basePrice: '650.00', seasonalPrice: '900.00', priceBeforeDiscount: '900.00', discountPercent: 20, pricePerPerson: '720.00' });
  });

  test('a seasonal price on the booking date does not matter, and a discount on the departure date does not matter', () => {
    const swapped = [seasonal('900', '2027-03-01', '2027-03-31'), discount('20', '2027-07-01', '2027-07-31')];
    expect(price(swapped).pricePerPerson).toBe('650.00');
  });

  test('DATE columns (Date objects at UTC midnight) and strings agree', () => {
    const asDates = [{ ...seasonal('800', new Date('2027-07-01T00:00:00Z'), new Date('2027-07-31T00:00:00Z')) }];
    expect(price(asDates, { departureDate: new Date('2027-07-31T00:00:00Z') }).pricePerPerson).toBe('800.00');
    expect(day(new Date('2027-07-31T00:00:00Z'))).toBe('2027-07-31');
    expect(day('2027-07-31')).toBe('2027-07-31');
  });

  test('totalFor multiplies exactly, without floating-point drift', () => {
    expect(totalFor('0.10', 3)).toBe('0.30'); // 0.1 * 3 in floats is 0.30000000000000004
    expect(totalFor('552.50', 9)).toBe('4972.50');
    expect(totalFor('650.00', 1)).toBe('650.00');
    expect(totalFor('0.00', 4)).toBe('0.00');
  });
});

describe('calculateRefund edges (BR-05, KAN-40)', () => {
  const refund = (today, over = {}) => calculateRefund({ amountPaid: '1300.00', departureDate: '2027-06-12', today, rules: DEFAULT_RULES, ...over });

  test('daysBetween counts calendar days, across months, years and leap days', () => {
    expect(daysBetween('2027-06-11', '2027-06-12')).toBe(1);
    expect(daysBetween('2027-06-12', '2027-06-12')).toBe(0);
    expect(daysBetween('2027-06-13', '2027-06-12')).toBe(-1);
    expect(daysBetween('2027-12-31', '2028-01-01')).toBe(1);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2); // 2028 is a leap year
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1);
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2); // across the Beirut summer-time change: still calendar days
  });

  test('the departure day itself and a past departure give 0%', () => {
    expect(refund('2027-06-12')).toMatchObject({ daysBefore: 0, percent: 0, refundAmount: '0.00' });
    expect(refund('2027-06-20')).toMatchObject({ daysBefore: -8, percent: 0, refundAmount: '0.00' });
  });

  test('far ahead (a year) still gives the top band', () => {
    expect(refund('2026-06-12')).toMatchObject({ daysBefore: 365, percent: 90, refundAmount: '1170.00' });
  });

  test('the percentage applies to what was actually paid (after earlier refunds)', () => {
    expect(refund('2027-03-01', { amountPaid: '650.00' }).refundAmount).toBe('585.00');
    expect(refund('2027-05-20', { amountPaid: '1299.99' }).refundAmount).toBe('650.00'); // 649.995 rounds half up
  });

  test('a custom policy (FR-ADM-04) is followed as given', () => {
    const generous = [
      { minDaysBefore: 7, maxDaysBefore: null, refundPercent: 100 },
      { minDaysBefore: 0, maxDaysBefore: 6, refundPercent: 25 },
    ];
    expect(refund('2027-06-05', { rules: generous })).toMatchObject({ daysBefore: 7, percent: 100, refundAmount: '1300.00' });
    expect(refund('2027-06-06', { rules: generous })).toMatchObject({ daysBefore: 6, percent: 25, refundAmount: '325.00' });
  });

  test('a gap in a policy gives 0%, never a crash', () => {
    const gappy = [{ minDaysBefore: 30, maxDaysBefore: null, refundPercent: 90 }];
    expect(refund('2027-06-01', { rules: gappy })).toMatchObject({ percent: 0, refundAmount: '0.00' });
    expect(refund('2027-06-01', { rules: [] })).toMatchObject({ percent: 0, refundAmount: '0.00' });
  });

  test('money arrives as Decimal, string or number and comes back as a 2-decimal string', () => {
    expect(refund('2027-03-01', { amountPaid: 1300 }).amountPaid).toBe('1300.00');
    expect(refund('2027-03-01', { amountPaid: '1300.5' })).toMatchObject({ amountPaid: '1300.50', refundAmount: '1170.45' });
  });
});

describe('assertFullAmount (FR-PAY-02, KAN-46)', () => {
  const booking = { totalPrice: '890.00' };

  test('the exact total passes, however it is written', () => {
    for (const amount of ['890', '890.00', '890.0', 890]) expect(() => assertFullAmount(booking, amount)).not.toThrow();
  });

  test('a cent more or less, a deposit or an overpayment is refused with the full total in the message', () => {
    for (const amount of ['889.99', '890.01', '300', '1780']) {
      let err;
      try {
        assertFullAmount(booking, amount);
      } catch (e) {
        err = e;
      }
      expect(err).toMatchObject({ status: 400, message: 'The amount must be the full total of $890.00. Deposits are not accepted.' });
      expect(err.details.amount).toHaveLength(1);
    }
  });

  test('large totals show thousands separators', () => {
    expect(() => assertFullAmount({ totalPrice: '12500.00' }, '12000')).toThrow('The amount must be the full total of $12,500.00. Deposits are not accepted.');
  });
});
