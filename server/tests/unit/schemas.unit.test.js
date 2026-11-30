// Unit tests for the shared validation schemas (the same rules run in the client forms and on the server).
// Edge cases at every limit: lengths, dates, money, counts, roles and branches.
// Tickets: KAN-24, KAN-25 (accounts), KAN-26 to KAN-29 (catalog), KAN-35, KAN-36, KAN-41 (booking),
// KAN-48, KAN-49 (office payments and refunds), KAN-53, KAN-54 (customers), KAN-72 (maintenance).
const {
  registerSchema,
  loginSchema,
  resetPasswordSchema,
  staffSetPasswordSchema,
  staffCreateWithBranchSchema,
  staffUpdateSchema,
  staffUpdateWithBranchSchema,
  branchCreateSchema,
  branchUpdateSchema,
  destinationSchema,
  destinationUpdateSchema,
  packageSchema,
  departureSchema,
  departureUpdateSchema,
  promotionSchema,
  isoDateSchema,
  moneySchema,
  travelerSchema,
  bookingCreateSchema,
  agentBookingCreateSchema,
  travelerChangeSchema,
  bookingCancelSchema,
  bookingReferenceSchema,
  officePaymentSchema,
  refundCompleteSchema,
  customerCreateSchema,
  customerUpdateSchema,
  customerSearchSchema,
  MAX_TRAVELERS,
} = require('@bb/shared');
const { maintenanceCreate } = require('../../src/modules/m11-admin/schemas');

const ok = (schema, value) => schema.safeParse(value).success;
const errorsOf = (schema, value) => schema.safeParse(value).error?.flatten().fieldErrors ?? {};
const formErrorsOf = (schema, value) => schema.safeParse(value).error?.flatten().formErrors ?? [];

describe('accounts (KAN-24, KAN-25)', () => {
  const person = { fullName: 'Rana Khoury', email: 'rana@example.com', phone: '+961 70 123 456', password: 'Travel2027' };

  test('password rule: 8 characters with a letter and a digit, at most 128', () => {
    const pw = (password) => ok(registerSchema, { ...person, password });
    expect(pw('abcdef12')).toBe(true); // exactly 8
    expect(pw('abcde12')).toBe(false); // 7
    expect(pw('abcdefgh')).toBe(false); // no digit
    expect(pw('12345678')).toBe(false); // no letter
    expect(pw(`a1${'x'.repeat(126)}`)).toBe(true); // exactly 128
    expect(pw(`a1${'x'.repeat(127)}`)).toBe(false); // 129
    expect(pw('pässwörd1')).toBe(true); // letters outside A-Z still count when an ASCII letter is present
  });

  test('email is trimmed and lower-cased; missing or malformed emails are refused', () => {
    expect(registerSchema.parse({ ...person, email: '  Rana@Example.COM ' }).email).toBe('rana@example.com');
    expect(ok(registerSchema, { ...person, email: 'rana@' })).toBe(false);
    expect(ok(registerSchema, { ...person, email: 'rana.example.com' })).toBe(false);
    expect(errorsOf(registerSchema, { ...person, email: undefined }).email).toEqual(['Enter your email address.']);
  });

  test('phone: 7 to 20 characters of digits, spaces, (), - and a leading +, with at least 7 digits', () => {
    const phone = (p) => ok(registerSchema, { ...person, phone: p });
    expect(phone('1234567')).toBe(true);
    expect(phone('123456')).toBe(false);
    expect(phone('+(961) 70-123-456')).toBe(true);
    expect(phone('-- -- --')).toBe(false); // 8 characters, no digits
    expect(phone('70 12 3a')).toBe(false); // a letter
    expect(phone('+961 70 123 456 7890 12')).toBe(false); // longer than 20
    expect(phone('96170+123456')).toBe(false); // + only at the start
  });

  test('full name: at least 2 characters after trimming, at most 120', () => {
    expect(ok(registerSchema, { ...person, fullName: ' R ' })).toBe(false);
    expect(ok(registerSchema, { ...person, fullName: 'Ra' })).toBe(true);
    expect(ok(registerSchema, { ...person, fullName: 'R'.repeat(121) })).toBe(false);
  });

  test('unknown fields such as role are stripped (TC-ACC-01-04)', () => {
    expect(registerSchema.parse({ ...person, role: 'SUPER_ADMIN', status: 'ACTIVE' })).not.toHaveProperty('role');
  });

  test('login needs a password but does not apply the new-password rule; 128 characters at most', () => {
    expect(ok(loginSchema, { email: 'a@b.co', password: 'x' })).toBe(true);
    expect(ok(loginSchema, { email: 'a@b.co', password: '' })).toBe(false);
    expect(ok(loginSchema, { email: 'a@b.co', password: 'x'.repeat(129) })).toBe(false);
  });

  test('reset and set-password: token length 10 to 200, the new password follows the rule', () => {
    expect(ok(resetPasswordSchema, { token: 'a'.repeat(10), newPassword: 'Travel2027' })).toBe(true);
    expect(ok(resetPasswordSchema, { token: 'a'.repeat(9), newPassword: 'Travel2027' })).toBe(false);
    expect(ok(resetPasswordSchema, { token: 'a'.repeat(201), newPassword: 'Travel2027' })).toBe(false);
    expect(ok(resetPasswordSchema, { token: 'a'.repeat(40), newPassword: 'short1' })).toBe(false);
    expect(ok(staffSetPasswordSchema, { newPassword: 'Travel2027' })).toBe(true);
    expect(ok(staffSetPasswordSchema, {})).toBe(false);
  });

  test('staff: agents and administrators need a branch, super admins never need one', () => {
    const staff = { fullName: 'Maya Fares', email: 'maya@bbtravel.test' };
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'AGENT', branchId: 2 })).toBe(true);
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'AGENT', branchId: '2' })).toBe(true); // a <select> value
    expect(errorsOf(staffCreateWithBranchSchema, { ...staff, role: 'AGENT', branchId: '' }).branchId).toEqual([
      'Choose the branch this person works in.',
    ]);
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'ADMINISTRATOR', branchId: null })).toBe(false);
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'SUPER_ADMIN' })).toBe(true);
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'AGENT', branchId: 0 })).toBe(false);
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'AGENT', branchId: 1.5 })).toBe(false);
    expect(ok(staffCreateWithBranchSchema, { ...staff, role: 'AGENT', branchId: 'abc' })).toBe(false);
  });

  test('staff: the customer role cannot be given to staff', () => {
    const res = staffCreateWithBranchSchema.safeParse({ fullName: 'Maya', email: 'm@b.co', role: 'CUSTOMER', branchId: 1 });
    expect(res.success).toBe(false);
    expect(res.error.flatten().fieldErrors.role).toEqual(['Choose Travel agent, Branch administrator or Super admin.']);
  });

  test('staff update: something must change; a role change to agent needs a branch on the super admin form', () => {
    expect(formErrorsOf(staffUpdateSchema, {})).toEqual(['Change the name, role or branch, then save.']);
    expect(ok(staffUpdateSchema, { fullName: 'Maya F.' })).toBe(true);
    expect(ok(staffUpdateWithBranchSchema, { role: 'AGENT' })).toBe(false);
    expect(ok(staffUpdateWithBranchSchema, { role: 'AGENT', branchId: 3 })).toBe(true);
    expect(ok(staffUpdateWithBranchSchema, { fullName: 'Maya F.' })).toBe(true); // no role change, no branch needed
  });

  test('branches: name and city 2 to 80 characters; an update must change something', () => {
    expect(ok(branchCreateSchema, { name: 'Beirut - Hamra', city: 'Beirut' })).toBe(true);
    expect(ok(branchCreateSchema, { name: 'B', city: 'Beirut' })).toBe(false);
    expect(ok(branchCreateSchema, { name: 'B'.repeat(81), city: 'Beirut' })).toBe(false);
    expect(ok(branchUpdateSchema, {})).toBe(false);
    expect(ok(branchUpdateSchema, { city: 'Tripoli' })).toBe(true);
  });
});

describe('catalog (KAN-26 to KAN-29)', () => {
  test('isoDate: only real calendar dates in YYYY-MM-DD', () => {
    const date = isoDateSchema('Enter the date.');
    expect(ok(date, '2027-06-12')).toBe(true);
    expect(ok(date, ' 2027-06-12 ')).toBe(true); // trimmed
    expect(ok(date, '2028-02-29')).toBe(true); // leap year
    expect(ok(date, '2027-02-29')).toBe(false);
    expect(ok(date, '2027-04-31')).toBe(false);
    expect(ok(date, '2027-13-01')).toBe(false);
    expect(ok(date, '2027-6-12')).toBe(false);
    expect(ok(date, '12/06/2027')).toBe(false);
    expect(ok(date, '2027-06-12T10:00:00Z')).toBe(false);
    expect(ok(date, '')).toBe(false);
  });

  test('money: more than 0, at most 2 decimals and 8 digits, numbers or strings, never negative', () => {
    const money = moneySchema('Price must be greater than 0.');
    expect(money.parse(540)).toBe('540');
    expect(money.parse(' 540.5 ')).toBe('540.5');
    expect(ok(money, '0.01')).toBe(true);
    expect(ok(money, '99999999.99')).toBe(true);
    expect(ok(money, '100000000')).toBe(false); // 9 digits
    expect(ok(money, '0')).toBe(false);
    expect(ok(money, '0.00')).toBe(false);
    expect(ok(money, '-50')).toBe(false);
    expect(ok(money, '10.555')).toBe(false);
    expect(ok(money, '1e3')).toBe(false);
    expect(ok(money, '')).toBe(false);
    expect(ok(money, null)).toBe(false);
    expect(errorsOfPkg({ pricePerPerson: '-50' }).pricePerPerson).toEqual(['Price must be greater than 0.']); // one message only
  });

  const errorsOfPkg = (over) =>
    errorsOf(packageSchema, {
      destinationId: 1,
      title: 'Cappadocia Balloon Weekend',
      description: 'Two nights in a cave hotel',
      durationDays: 3,
      pricePerPerson: '540.00',
      includedServices: 'Hotel, balloon flight',
      ...over,
    });

  test('package: duration 1 to 60 whole days; destination id must be a positive integer', () => {
    expect(errorsOfPkg({})).toEqual({});
    expect(errorsOfPkg({ durationDays: 0 }).durationDays).toEqual(['Duration must be at least 1 day.']);
    expect(errorsOfPkg({ durationDays: 60 })).toEqual({});
    expect(errorsOfPkg({ durationDays: 61 }).durationDays).toEqual(['Duration can be at most 60 days.']);
    expect(errorsOfPkg({ durationDays: 2.5 }).durationDays).toEqual(['Duration must be a whole number of days.']);
    expect(errorsOfPkg({ destinationId: 0 }).destinationId).toEqual(['Choose a destination.']);
    expect(errorsOfPkg({ title: '   ' }).title).toEqual(['Title is required.']);
    expect(errorsOfPkg({ title: 'T'.repeat(161) }).title).toBeDefined();
  });

  test('destination: every field required; an update must change something', () => {
    expect(ok(destinationSchema, { name: 'Cappadocia', country: 'Turkey', description: 'Valleys' })).toBe(true);
    expect(errorsOf(destinationSchema, { name: 'Cappadocia', country: '  ', description: 'x' }).country).toEqual(['Country is required.']);
    expect(ok(destinationUpdateSchema, {})).toBe(false);
    expect(ok(destinationUpdateSchema, { country: 'Türkiye' })).toBe(true);
  });

  test('departure: return strictly after departure; places 1 to 500', () => {
    const dep = (over) => departureSchema.safeParse({ departureDate: '2027-10-08', returnDate: '2027-10-12', totalPlaces: 25, ...over });
    expect(dep({}).success).toBe(true);
    expect(dep({ returnDate: '2027-10-08' }).error.flatten().fieldErrors.returnDate).toEqual(['The return date must be after the departure date.']);
    expect(dep({ returnDate: '2027-10-09' }).success).toBe(true); // one night
    expect(dep({ totalPlaces: 0 }).success).toBe(false);
    expect(dep({ totalPlaces: 500 }).success).toBe(true);
    expect(dep({ totalPlaces: 501 }).success).toBe(false);
    expect(dep({ totalPlaces: '25' }).success).toBe(true); // form value
    expect(dep({ returnDate: '2028-01-02', departureDate: '2027-12-30' }).success).toBe(true); // across the new year
    expect(ok(departureUpdateSchema, {})).toBe(false);
    expect(ok(departureUpdateSchema, { totalPlaces: 30 })).toBe(true);
  });

  test('promotion: end on or after start; a discount is 1 to 100%; a seasonal price can be any positive amount', () => {
    const promo = (over) => promotionSchema.safeParse({ name: 'Summer', type: 'DISCOUNT', value: '10', startDate: '2027-06-01', endDate: '2027-06-30', ...over });
    expect(promo({}).success).toBe(true);
    expect(promo({ endDate: '2027-06-01' }).success).toBe(true); // one day
    expect(promo({ endDate: '2027-05-31' }).success).toBe(false);
    expect(promo({ value: '100' }).success).toBe(true);
    expect(promo({ value: '100.01' }).success).toBe(false);
    expect(promo({ value: '0.5' }).success).toBe(false);
    expect(promo({ value: '1' }).success).toBe(true);
    expect(promo({ type: 'SEASONAL_PRICE', value: '799.99' }).success).toBe(true);
    expect(promo({ type: 'COUPON' }).error.flatten().fieldErrors.type).toEqual(['Choose Seasonal price or Discount.']);
  });
});

describe('booking (KAN-35, KAN-36, KAN-39, KAN-40, KAN-41)', () => {
  const t = (over = {}) => ({ fullName: 'Rana Khoury', dateOfBirth: '1990-05-01', passportNo: 'LR1048372', passportExpiry: '2030-01-01', ...over });

  test('passport number: spaces removed and upper-cased; 5 to 20 letters or digits', () => {
    expect(travelerSchema.parse(t({ passportNo: ' lr 104 8372 ' })).passportNo).toBe('LR1048372');
    expect(ok(travelerSchema, t({ passportNo: 'AB123' }))).toBe(true);
    expect(ok(travelerSchema, t({ passportNo: 'AB12' }))).toBe(false);
    expect(ok(travelerSchema, t({ passportNo: 'A'.repeat(20) }))).toBe(true);
    expect(ok(travelerSchema, t({ passportNo: 'A'.repeat(21) }))).toBe(false);
    expect(ok(travelerSchema, t({ passportNo: 'LR-1048372' }))).toBe(false);
    expect(ok(travelerSchema, t({ passportNo: '' }))).toBe(false);
    expect(ok(travelerSchema, t({ passportNo: 12345678 }))).toBe(false); // a number is not a passport string
  });

  test('traveler dates must be real dates; name 2 to 120', () => {
    expect(ok(travelerSchema, t({ dateOfBirth: '1990-02-30' }))).toBe(false);
    expect(ok(travelerSchema, t({ passportExpiry: 'soon' }))).toBe(false);
    expect(ok(travelerSchema, t({ fullName: 'R' }))).toBe(false);
  });

  test('TC-BKG-01-03: 1 to 9 travelers', () => {
    const create = (n) => bookingCreateSchema.safeParse({ departureId: 1, travelers: Array.from({ length: n }, () => t()) });
    expect(MAX_TRAVELERS).toBe(9);
    expect(create(0).success).toBe(false);
    expect(create(1).success).toBe(true);
    expect(create(9).success).toBe(true);
    expect(create(10).success).toBe(false);
    expect(create(10).error.flatten().fieldErrors.travelers).toEqual(['A booking must have between 1 and 9 travelers.']);
    expect(bookingCreateSchema.safeParse({ departureId: 1 }).success).toBe(false);
  });

  test('departure id: a positive integer (a string from the URL is accepted)', () => {
    expect(ok(bookingCreateSchema, { departureId: '7', travelers: [t()] })).toBe(true);
    expect(ok(bookingCreateSchema, { departureId: 0, travelers: [t()] })).toBe(false);
    expect(ok(bookingCreateSchema, { departureId: 'abc', travelers: [t()] })).toBe(false);
  });

  test('agent bookings also need the customer', () => {
    expect(ok(agentBookingCreateSchema, { departureId: 1, travelers: [t()] })).toBe(false);
    expect(ok(agentBookingCreateSchema, { departureId: 1, customerId: 4, travelers: [t()] })).toBe(true);
  });

  test('traveler changes carry each traveler id', () => {
    expect(ok(travelerChangeSchema, { travelers: [t()] })).toBe(false);
    expect(ok(travelerChangeSchema, { travelers: [t({ id: 12 })] })).toBe(true);
    expect(ok(travelerChangeSchema, { travelers: [t({ id: -1 })] })).toBe(false);
    expect(ok(travelerChangeSchema, { travelers: [] })).toBe(false);
  });

  test('cancel reason: 3 to 300 characters after trimming', () => {
    expect(ok(bookingCancelSchema, { reason: '  ab ' })).toBe(false);
    expect(ok(bookingCancelSchema, { reason: 'abc' })).toBe(true);
    expect(ok(bookingCancelSchema, { reason: 'x'.repeat(300) })).toBe(true);
    expect(ok(bookingCancelSchema, { reason: 'x'.repeat(301) })).toBe(false);
    expect(ok(bookingCancelSchema, {})).toBe(false);
  });

  test('a typed reference is trimmed and upper-cased; exactly 6 letters or digits', () => {
    expect(bookingReferenceSchema.parse(' k7p2qx ')).toBe('K7P2QX');
    expect(ok(bookingReferenceSchema, 'K7P2Q')).toBe(false);
    expect(ok(bookingReferenceSchema, 'K7P2QXZ')).toBe(false);
    expect(ok(bookingReferenceSchema, 'K7P-QX')).toBe(false);
  });
});

describe('office payments and refunds (KAN-48, KAN-49)', () => {
  const pay = (over) => officePaymentSchema.safeParse({ reference: 'k7p2qx', amount: '890', method: 'CASH', paidOn: '2027-03-01', receiptNo: 'R-2027-0154', ...over });

  test('a cash payment with its receipt passes and the reference is upper-cased', () => {
    const res = pay({});
    expect(res.success).toBe(true);
    expect(res.data.reference).toBe('K7P2QX');
  });

  test('the receipt or transfer number is required, with the right message for each method', () => {
    expect(pay({ receiptNo: undefined }).error.flatten().fieldErrors.receiptNo).toEqual(['Receipt number is required.']);
    expect(pay({ method: 'BANK_TRANSFER', receiptNo: '   ' }).error.flatten().fieldErrors.receiptNo).toEqual(['Transfer number is required.']);
    expect(pay({ receiptNo: 'R'.repeat(61) }).success).toBe(false);
  });

  test('card cannot be recorded at the office; amount and date must be valid', () => {
    expect(pay({ method: 'CARD' }).error.flatten().fieldErrors.method).toEqual(['Choose Cash or Bank transfer.']);
    expect(pay({ amount: '0' }).success).toBe(false);
    expect(pay({ amount: '890.001' }).success).toBe(false);
    expect(pay({ paidOn: '2027-02-30' }).success).toBe(false);
  });

  test('refund completion needs a receipt; the amount is optional', () => {
    expect(ok(refundCompleteSchema, { paidOn: '2027-03-01', receiptNo: 'RF-2027-0032' })).toBe(true);
    expect(ok(refundCompleteSchema, { paidOn: '2027-03-01', receiptNo: ' ' })).toBe(false);
    expect(ok(refundCompleteSchema, { paidOn: '2027-03-01', receiptNo: 'RF-1', amount: '-1' })).toBe(false);
  });
});

describe('customers (KAN-53, KAN-54)', () => {
  test('a customer record has no password and follows the registration rules', () => {
    const parsed = customerCreateSchema.parse({ fullName: 'Georges Nassar', email: 'G@Example.com', phone: '70123456', password: 'x' });
    expect(parsed).toEqual({ fullName: 'Georges Nassar', email: 'g@example.com', phone: '70123456' });
    expect(ok(customerCreateSchema, { fullName: 'Georges', email: 'bad', phone: '70123456' })).toBe(false);
  });

  test('an update must change something; one field is enough', () => {
    expect(ok(customerUpdateSchema, {})).toBe(false);
    expect(ok(customerUpdateSchema, { phone: '+961 3 555 666' })).toBe(true);
    expect(ok(customerUpdateSchema, { phone: '12' })).toBe(false);
  });

  test('search: trimmed, empty by default, at most 120 characters', () => {
    expect(customerSearchSchema.parse({})).toEqual({ search: '' });
    expect(customerSearchSchema.parse({ search: '  khou ' })).toEqual({ search: 'khou' });
    expect(ok(customerSearchSchema, { search: 'k'.repeat(121) })).toBe(false);
  });
});

describe('maintenance notices (KAN-72)', () => {
  test('times need a date, a time and an offset; the message is 10 to 300 characters', () => {
    const notice = (over) => maintenanceCreate.safeParse({ startsAt: '2027-03-10T01:00:00+02:00', endsAt: '2027-03-10T02:00:00+02:00', message: 'Booking is paused.', ...over });
    expect(notice({}).success).toBe(true);
    expect(notice({ startsAt: '2027-03-10T01:00:00Z' }).success).toBe(true);
    expect(notice({ startsAt: '2027-03-10' }).success).toBe(false);
    expect(notice({ startsAt: '2027-03-10T01:00:00' }).success).toBe(false); // no offset: ambiguous
    expect(notice({ message: 'Too short' }).success).toBe(false); // 9 characters
    expect(notice({ message: 'x'.repeat(301) }).success).toBe(false);
  });
});
