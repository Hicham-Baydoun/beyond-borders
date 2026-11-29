// FR-SRC-01 search, FR-SRC-03 package details, FR-SRC-04 places left. Public: no login.
// Runs against the local bbtms_test database (never the shared one).
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m03search');
const L = f.label;
const search = (q) => request(app).get(`/api/v1/search?${new URLSearchParams(q)}`);

let istanbul;
let dubai;
let rana;
beforeAll(async () => {
  await f.cleanup();
  rana = await f.customer();
  istanbul = await f.trip({ name: 'Istanbul', price: 650, departures: [['2027-06-12', '2027-06-16', 20], ['2027-09-10', '2027-09-14', 20]] });
  dubai = await f.trip({ name: 'Dubai', country: 'United Arab Emirates', price: 720, departures: [['2027-04-15', '2027-04-18', 10]] });
  // Dubai Apr. 15: 8 of 10 places taken, so 2 are left.
  await f.booking({ departure: dubai.departure, customerId: rana.id, status: 'CONFIRMED', travelers: 8 });
});
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-SRC-01 search', () => {
  test('TC-SRC-01-01: Istanbul, June 2027, max $700, 2 travelers, without logging in', async () => {
    const res = await search({ destination: `Istanbul ${L}`, from: '2027-06-01', to: '2027-06-30', maxPrice: 700, travelers: 2 }).expect(200);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({
      title: `Istanbul City Break ${L}`,
      departureDate: '2027-06-12',
      returnDate: '2027-06-16',
      pricePerPerson: '650.00',
      placesLeft: 20,
      oldPrice: null,
    });
  });

  test('TC-SRC-01-02: Dubai with 2 places left is hidden for 3 travelers and shown for 2', async () => {
    const term = `Dubai ${L}`;
    expect((await search({ destination: term, travelers: 3 })).body.results).toHaveLength(0);
    const two = await search({ destination: term, travelers: 2 });
    expect(two.body.results).toHaveLength(1);
    expect(two.body.results[0].placesLeft).toBe(2);
  });

  test('TC-SRC-01-03: max $600 finds nothing; with the clock at Jun. 13, 2027 the Jun. 12 departure is hidden', async () => {
    expect((await search({ destination: `Istanbul ${L}`, maxPrice: 600 })).body.results).toHaveLength(0);
    clock.setNow('2027-06-13T09:00:00Z');
    const res = await search({ destination: `Istanbul ${L}` });
    expect(res.body.results.map((r) => r.departureDate)).toEqual(['2027-09-10']);
  });

  test('the budget uses the effective price: a discount brings a trip under it', async () => {
    const t = await f.trip({ name: 'Paris', country: 'France', price: 700 });
    await prisma.promotion.create({
      data: { packageId: t.pkg.id, name: 'Sale', type: 'DISCOUNT', value: 20, startDate: new Date('2026-01-01'), endDate: new Date('2028-12-31') },
    });
    const res = await search({ destination: `Paris ${L}`, maxPrice: 600 });
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({ pricePerPerson: '560.00', oldPrice: '700.00', discountPercent: 20 });
  });

  test('the home page date means "on or after"; % in a search term is a letter, not a wildcard', async () => {
    const res = await search({ destination: `Istanbul ${L}`, date: '2027-07-01' });
    expect(res.body.results.map((r) => r.departureDate)).toEqual(['2027-09-10']);
    expect((await search({ destination: '%' })).body.results.every((r) => r.title.includes('%'))).toBe(true);
  });

  test('bad filters are explained', async () => {
    const res = await search({ travelers: 10, from: '2027-07-01', to: '2027-06-01' }).expect(400);
    expect(res.body.details.travelers[0]).toMatch(/at most 9/);
  });
});

describe('FR-SRC-03 package details', () => {
  test('a visitor sees the package, its future departures with places left and price, and "no reviews yet"', async () => {
    clock.setNow('2027-06-13T09:00:00Z');
    const res = await request(app).get(`/api/v1/packages/${istanbul.pkg.id}`).expect(200);
    const p = res.body.package;
    expect(p).toMatchObject({ title: `Istanbul City Break ${L}`, includedServices: 'Flights, hotel', reviewCount: 0, averageRating: null });
    expect(p.departures.map((d) => d.departureDate)).toEqual(['2027-09-10']); // Jun. 12 is in the past now
    expect(p.departures[0]).toMatchObject({ placesLeft: 20, pricePerPerson: '650.00' });
    expect(p.fromPrice.pricePerPerson).toBe('650.00');
  });

  test('an unknown package is 404', async () => {
    await request(app).get('/api/v1/packages/999999').expect(404);
  });
});

describe('one departure, for the booking page', () => {
  test('shows dates, price and places left; a past departure is 404', async () => {
    const res = await request(app).get(`/api/v1/departures/${dubai.departure.id}`).expect(200);
    expect(res.body.departure).toMatchObject({ departureDate: '2027-04-15', placesLeft: 2, pricePerPerson: '720.00' });
    expect(res.body.departure.package.destination.country).toBe('United Arab Emirates');
    clock.setNow('2027-05-01T09:00:00Z');
    await request(app).get(`/api/v1/departures/${dubai.departure.id}`).expect(404);
  });
});

describe('FR-SRC-04 places left', () => {
  test('TC-SRC-04-01/02: only confirmed bookings and holds still running count; a hold that ends frees its places', async () => {
    const t = await f.trip({ name: 'Antalya', price: 890, departures: [['2027-07-03', '2027-07-09', 30]] });
    const d = t.departure;
    const soon = new Date(Date.now() + 60_000);
    await f.booking({ departure: d, customerId: rana.id, status: 'CONFIRMED', travelers: 4 });
    await f.booking({ departure: d, customerId: rana.id, status: 'PENDING', travelers: 2, holdUntil: soon });
    await f.booking({ departure: d, customerId: rana.id, status: 'EXPIRED', travelers: 3 });
    await f.booking({ departure: d, customerId: rana.id, status: 'CANCELLED', travelers: 2 });
    const confirmed2 = await f.booking({ departure: d, customerId: rana.id, status: 'CONFIRMED', travelers: 2 });

    const left = async () => (await search({ destination: `Antalya ${L}` })).body.results[0].placesLeft;
    expect(await left()).toBe(22); // 30 - 4 - 2 (held) - 2
    const page = await request(app).get(`/api/v1/packages/${t.pkg.id}`);
    expect(page.body.package.departures[0].placesLeft).toBe(22);

    clock.setNow(new Date(soon.getTime() + 1000).toISOString()); // the hold has ended
    expect(await left()).toBe(24);
    clock.reset();
    await prisma.booking.update({ where: { id: confirmed2.id }, data: { status: 'CANCELLED' } });
    clock.setNow(new Date(soon.getTime() + 1000).toISOString());
    expect(await left()).toBe(26);
  });
});
