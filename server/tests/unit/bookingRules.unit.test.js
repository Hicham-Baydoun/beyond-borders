// Unit tests for booking rules without the database: the state machine (KAN-44), references (KAN-38),
// the traveler checks shared by online, agent and change flows (KAN-35, KAN-36, KAN-39, KAN-41) and the
// timing constants of BR-02 and BR-04 (KAN-37, KAN-39, KAN-41, KAN-42).
const { TRANSITIONS, canTransition, assertTransition } = require('../../src/modules/m04-booking/stateMachine');
const { generateReference, ALPHABET } = require('../../src/modules/m04-booking/reference');
const service = require('../../src/modules/m04-booking/service');
const clock = require('../../src/lib/clock');

const STATUSES = ['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'COMPLETED'];

afterEach(() => clock.reset());

describe('state machine (FR-BKG-10, KAN-44)', () => {
  const allowed = [
    ['PENDING', 'CONFIRMED'],
    ['PENDING', 'EXPIRED'],
    ['PENDING', 'CANCELLED'],
    ['CONFIRMED', 'COMPLETED'],
    ['CONFIRMED', 'CANCELLED'],
    ['CANCELLED', 'REFUNDED'],
  ];

  test.each(STATUSES.flatMap((from) => STATUSES.map((to) => [from, to])))('%s -> %s', (from, to) => {
    const expected = allowed.some(([f, t]) => f === from && t === to);
    expect(canTransition(from, to)).toBe(expected);
    if (expected) expect(() => assertTransition(from, to)).not.toThrow();
    else expect(() => assertTransition(from, to)).toThrow(expect.objectContaining({ status: 409 }));
  });

  test('a status never changes to itself (no silent repeat of a confirmation)', () => {
    for (const s of STATUSES) expect(canTransition(s, s)).toBe(false);
  });

  test('unknown or missing statuses are refused, never crash', () => {
    expect(canTransition('ON_HOLD', 'CONFIRMED')).toBe(false);
    expect(canTransition(undefined, 'CONFIRMED')).toBe(false);
    expect(canTransition('PENDING', undefined)).toBe(false);
    expect(() => assertTransition('ON_HOLD', 'CONFIRMED')).toThrow('This booking is on_hold, so it cannot become confirmed.');
  });

  test('refusals carry a code and both statuses for the client', () => {
    try {
      assertTransition('CANCELLED', 'CONFIRMED');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.details).toEqual({ code: 'BAD_TRANSITION', from: 'CANCELLED', to: 'CONFIRMED' });
      expect(err.message).toBe('This booking is cancelled, so it cannot become confirmed.');
    }
  });

  test('the table cannot be changed at run time', () => {
    expect(Object.isFrozen(TRANSITIONS)).toBe(true);
    expect(() => {
      'use strict';
      TRANSITIONS.EXPIRED = ['CONFIRMED'];
    }).toThrow();
  });
});

describe('references (FR-BKG-04, KAN-38)', () => {
  test('the alphabet has 31 readable characters, without 0, O, 1, I or L', () => {
    expect(ALPHABET).toHaveLength(31);
    expect(new Set(ALPHABET).size).toBe(31);
    for (const c of '0O1IL') expect(ALPHABET).not.toContain(c);
  });

  test('every reference passes the booking-reference schema the pages use', () => {
    const { bookingReferenceSchema } = require('@bb/shared');
    for (let i = 0; i < 500; i += 1) expect(bookingReferenceSchema.safeParse(generateReference()).success).toBe(true);
  });

  test('every character of the alphabet is used, and in every position (no stuck position)', () => {
    const seen = Array.from({ length: 6 }, () => new Set());
    for (let i = 0; i < 5000; i += 1) [...generateReference()].forEach((c, p) => seen[p].add(c));
    for (const position of seen) expect(position.size).toBe(31);
  });
});

describe('traveler checks (FR-BKG-01, FR-BKG-02)', () => {
  const departure = { returnDate: '2027-06-16' };
  const t = (over = {}) => ({ fullName: 'Rana Khoury', dateOfBirth: '1990-05-01', passportExpiry: '2030-01-01', ...over });
  const check = (travelers, today = '2027-03-01') => () => service.validateTravelers(departure, travelers, today);

  test('a baby born today is accepted; born tomorrow is refused, naming the traveler and the field', () => {
    expect(check([t({ dateOfBirth: '2027-03-01' })])).not.toThrow();
    let err;
    try {
      check([t(), t({ fullName: 'Karim Haddad', dateOfBirth: '2027-03-02' })])();
    } catch (e) {
      err = e;
    }
    expect(err.status).toBe(400);
    expect(err.message).toBe("The date of birth of Karim Haddad can't be in the future.");
    expect(Object.keys(err.details)).toEqual(['travelers.1.dateOfBirth']);
  });

  test('passport expiry: the day before the return is refused, the return day and later are accepted', () => {
    expect(check([t({ passportExpiry: '2027-06-15' })])).toThrow('The passport of Rana Khoury expires before the return date (Jun 16, 2027).');
    expect(check([t({ passportExpiry: '2027-06-16' })])).not.toThrow();
    expect(check([t({ passportExpiry: '2027-06-17' })])).not.toThrow();
  });

  test('an already-expired passport is refused too', () => {
    expect(check([t({ passportExpiry: '2020-01-01' })])).toThrow(/expires before the return date/);
  });

  test('the first wrong traveler is reported, by position', () => {
    try {
      check([t(), t({ fullName: 'B', passportExpiry: '2027-01-01' }), t({ fullName: 'C', passportExpiry: '2027-01-01' })])();
    } catch (err) {
      expect(Object.keys(err.details)).toEqual(['travelers.1.passportExpiry']);
    }
    expect.assertions(1);
  });

  test('a passport expiring across the new year is compared as a date, not as text order of other formats', () => {
    const newYear = { returnDate: '2028-01-02' };
    expect(() => service.validateTravelers(newYear, [t({ passportExpiry: '2028-01-01' })], '2027-03-01')).toThrow();
    expect(() => service.validateTravelers(newYear, [t({ passportExpiry: '2028-01-02' })], '2027-03-01')).not.toThrow();
  });
});

describe('timing rules (BR-02, BR-04)', () => {
  test('online hold 15 minutes, agent hold 24 hours, traveler changes until 7 days before', () => {
    expect(service.HOLD_MINUTES).toBe(15);
    expect(service.AGENT_HOLD_HOURS).toBe(24);
    expect(service.CHANGE_DAYS).toBe(7);
  });
});
