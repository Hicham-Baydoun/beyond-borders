// FR-BKG-01 to 04 and 10: online booking, passport check, no overbooking, references, status rules.
// The race tests run against real PostgreSQL (the local bbtms_test database), never a mock.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { Events, on } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');
const { TRANSITIONS, canTransition, assertTransition } = require('../stateMachine');
const { generateReference, ALPHABET } = require('../reference');
const { validateTravelers } = require('../service');

const app = createApp();
const f = fixtures('m04booking');

const created = [];
on(Events.BOOKING_CREATED, (p) => created.push(p));

const traveler = (fullName, over = {}) => ({ fullName, dateOfBirth: '1990-05-01', passportNo: 'LR 1048372', passportExpiry: '2030-01-01', ...over });
const travelers = (n) => Array.from({ length: n }, (_, i) => traveler(`Traveler ${i + 1}`));

let rana;
let asRana;
beforeAll(async () => {
  await f.cleanup();
  rana = await f.customer();
  asRana = await f.loggedIn(app, rana);
});
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-BKG-10 state machine', () => {
  const ALL = Object.keys(TRANSITIONS);
  const allowed = [
    ['PENDING', 'CONFIRMED'],
    ['PENDING', 'EXPIRED'],
    ['PENDING', 'CANCELLED'],
    ['CONFIRMED', 'COMPLETED'],
    ['CONFIRMED', 'CANCELLED'],
    ['CANCELLED', 'REFUNDED'],
  ];
  test('exactly the six allowed changes are allowed; every other pair is refused', () => {
    for (const from of ALL) {
      for (const to of ALL) {
        const ok = allowed.some(([a, b]) => a === from && b === to);
        expect([from, to, canTransition(from, to)]).toEqual([from, to, ok]);
        if (!ok) expect(() => assertTransition(from, to)).toThrow();
      }
    }
  });
  test('final statuses explain themselves (TC-BKG-10-02)', () => {
    expect(() => assertTransition('EXPIRED', 'CONFIRMED')).toThrow('This booking has expired. Create a new booking.');
    expect(() => assertTransition('COMPLETED', 'CANCELLED')).toThrow(/completed/);
  });
});

describe('FR-BKG-04 references', () => {
  test('6 characters from the readable alphabet; 2,000 in a row are all different', () => {
    const refs = new Set(Array.from({ length: 2000 }, generateReference));
    expect(refs.size).toBe(2000);
    for (const r of refs) expect(r).toMatch(/^[A-Z0-9]{6}$/);
    expect(ALPHABET).not.toMatch(/[01OIL]/);
  });
});

describe('FR-BKG-02 passport must be valid until the return date', () => {
  const departure = { returnDate: '2027-06-16' };
  test('TC-BKG-02-01: an expiry the day before the return is refused, naming the traveler and the date', () => {
    expect(() => validateTravelers(departure, [traveler('Jad Khoury', { passportExpiry: '2027-06-15' })], '2027-03-01')).toThrow(
      'The passport of Jad Khoury expires before the return date (Jun 16, 2027).',
    );
  });
  test('TC-BKG-02-02: an expiry on the return date, or after it, is accepted', () => {
    for (const passportExpiry of ['2027-06-16', '2027-06-17']) {
      expect(() => validateTravelers(departure, [traveler('Jad Khoury', { passportExpiry })], '2027-03-01')).not.toThrow();
    }
  });
  test('the API says which traveler field is wrong', async () => {
    const t = await f.trip();
    const res = await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Rana'), traveler('Jad', { passportExpiry: '2027-06-15' })] });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details)).toEqual(['travelers.1.passportExpiry']);
    expect(await prisma.booking.count({ where: { departureId: t.departure.id } })).toBe(0);
  });
});

describe('FR-BKG-01 online booking', () => {
  test('TC-BKG-01-01: 2 travelers on Istanbul Jun. 12 give a Pending booking, a 6-character reference, $1,300.00 and a 15-minute hold', async () => {
    const t = await f.trip({ price: 650 });
    const before = Date.now();
    const res = await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Rana Khoury'), traveler('Jad Khoury')] }).expect(201);
    const b = res.body.booking;
    expect(b).toMatchObject({ status: 'PENDING', totalPrice: '1300.00', pricePerPerson: '650.00', travelers: 2 });
    expect(b.reference).toMatch(/^[A-Z0-9]{6}$/);
    const holdMs = new Date(b.holdUntil).getTime() - before;
    expect(holdMs).toBeGreaterThan(14 * 60_000);
    expect(holdMs).toBeLessThanOrEqual(15 * 60_000 + 5000);
    expect(created.some((e) => e.reference === b.reference && e.customerId === rana.id)).toBe(true);

    // Passports are encrypted; only the last 3 characters are stored in clear.
    const row = await prisma.traveler.findFirst({ where: { booking: { reference: b.reference } } });
    expect(row.passportLast3).toBe('372');
    expect(row.passportNoEncrypted).not.toContain('1048372');
  });

  test('TC-BKG-01-02: without a session the API answers 401; staff must name the customer they book for', async () => {
    const t = await f.trip();
    await request(app).post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(1) }).expect(401);
    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    const res = await agent.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(1) }).expect(400);
    expect(res.body.details.customerId).toEqual(['Choose the customer.']);
  });

  test('TC-BKG-01-03: 0 travelers is refused, 1 and 9 are accepted, 10 is refused', async () => {
    const t = await f.trip({ places: 20 });
    const send = (n) => asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(n) });
    for (const [n, status] of [[0, 400], [1, 201], [9, 201], [10, 400]]) {
      const res = await send(n);
      expect([n, res.status]).toEqual([n, status]);
      if (status === 400) expect(res.body.details.travelers[0]).toBe('A booking must have between 1 and 9 travelers.');
    }
  });

  test('TC-BKG-01-04: a missing passport number or a future date of birth is refused and nothing is held', async () => {
    const t = await f.trip();
    const noPassport = await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [{ ...traveler('Rana'), passportNo: '' }] });
    expect(noPassport.status).toBe(400);
    const future = await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Baby', { dateOfBirth: '2030-01-01' })] });
    expect(future.status).toBe(400);
    expect(future.body.details['travelers.0.dateOfBirth'][0]).toMatch(/can't be in the future/);
    expect(await prisma.booking.count({ where: { departureId: t.departure.id } })).toBe(0);
  });

  test('a departure in the past, or of an archived package, cannot be booked', async () => {
    const t = await f.trip();
    await prisma.package.update({ where: { id: t.pkg.id }, data: { status: 'ARCHIVED' } });
    expect((await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(1) })).status).toBe(409);
    await prisma.package.update({ where: { id: t.pkg.id }, data: { status: 'ACTIVE' } });
    clock.setNow('2027-06-12T10:00:00Z');
    const later = await f.loggedIn(app, rana);
    expect((await later.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(1) })).status).toBe(409);
  });
});

describe('FR-BKG-03 no overbooking', () => {
  test('TC-BKG-03-01/02: 3 of 20 leaves 17; asking for 3 when 2 are left is refused and saves nothing', async () => {
    const t = await f.trip({ places: 20 });
    await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(3) }).expect(201);
    const page = await request(app).get(`/api/v1/packages/${t.pkg.id}`);
    expect(page.body.package.departures[0].placesLeft).toBe(17);

    const small = await f.trip({ places: 2 });
    const res = await asRana.post('/api/v1/bookings').send({ departureId: small.departure.id, travelers: travelers(3) });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Only 2 places are left on this departure.');
    expect(await prisma.booking.count({ where: { departureId: small.departure.id } })).toBe(0);
  });

  test('TC-BKG-03-03: two parallel requests for the last 2 places: exactly one wins, 20 times in a row', async () => {
    const other = await f.loggedIn(app, await f.customer());
    for (let round = 0; round < 20; round += 1) {
      const t = await f.trip({ places: 2, name: `Race${round}` });
      const body = { departureId: t.departure.id, travelers: travelers(2) };
      const results = await Promise.all([asRana.post('/api/v1/bookings').send(body), other.post('/api/v1/bookings').send(body)]);
      const codes = results.map((r) => r.status).sort();
      expect([round, codes]).toEqual([round, [201, 409]]);
      expect(await prisma.traveler.count({ where: { booking: { departureId: t.departure.id } } })).toBe(2);
    }
  }, 60_000);

  test('many customers at once never take more places than exist', async () => {
    const t = await f.trip({ places: 5, name: 'Crowd' });
    const people = await Promise.all(Array.from({ length: 8 }, async () => f.loggedIn(app, await f.customer())));
    const results = await Promise.all(people.map((p) => p.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: travelers(1) })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
  }, 30_000);
});

describe('reading a booking', () => {
  test('the owner sees it with masked passports; other customers get 404; staff see full passport numbers', async () => {
    const t = await f.trip();
    const ref = (await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Rana Khoury')] }).expect(201)).body.booking.reference;

    const mine = await asRana.get(`/api/v1/bookings/${ref}`).expect(200);
    expect(mine.body.booking).toMatchObject({ reference: ref, status: 'PENDING', holdActive: true });
    expect(mine.body.booking.departure.package.title).toBe(t.pkg.title);
    expect(mine.body.booking.travelers[0]).toMatchObject({ passportNo: '**372', passportMasked: true });

    const stranger = await f.loggedIn(app, await f.customer());
    await stranger.get(`/api/v1/bookings/${ref}`).expect(404);

    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    const staffView = await agent.get(`/api/v1/bookings/${ref}`).expect(200);
    expect(staffView.body.booking.travelers[0].passportNo).toBe('LR1048372');
    await asRana.get('/api/v1/bookings/bad').expect(400);
  });
});
