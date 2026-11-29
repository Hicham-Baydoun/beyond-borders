// FR-CAT-01 to 04 through the API: destinations and photos, packages, departures, prices.
// Runs against the local bbtms_test database (never the shared one).
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { Events, on } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m02catalog');
const L = f.label;

const events = [];
on(Events.CATALOG_CHANGED, (p) => events.push(p));

// Smallest valid images: the server checks the first bytes, not the file name.
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00]);

let admin;
let adminAccount;
beforeAll(async () => {
  await f.cleanup();
  adminAccount = await f.staff('ADMINISTRATOR');
  admin = await f.loggedIn(app, adminAccount);
});
// Moving the clock ends idle sessions (30 minutes), so tests that move it log in again afterwards.
const moveClock = async (iso) => {
  clock.setNow(iso);
  return f.loggedIn(app, adminAccount);
};
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const newDestination = (name = 'Cappadocia') =>
  admin.post('/api/v1/destinations').send({ name: `${name} ${L}`, country: 'Turkey', description: 'Fairy chimneys and balloons.' });

describe('FR-CAT-01 destinations and photos', () => {
  test('TC-CAT-01-01: add Cappadocia with 2 photos; both thumbnails are served; the change is announced', async () => {
    const res = await newDestination().expect(201);
    const id = res.body.destination.id;
    const up = await admin
      .post(`/api/v1/destinations/${id}/photos`)
      .attach('photos', JPG, 'balloons.jpg')
      .attach('photos', PNG, 'valley.png')
      .expect(201);
    expect(up.body.destination.photos).toHaveLength(2);
    const img = await request(app).get(up.body.destination.photos[0].url).expect(200);
    expect(img.headers['content-type']).toMatch(/image\/jpeg/);
    expect(events.some((e) => e.entity === 'destination' && e.entityId === id && e.action === 'created')).toBe(true);
    expect(events.some((e) => e.entityId === id && e.action === 'photos_added' && e.count === 2)).toBe(true);
  });

  test('a file that is not a JPG or PNG is refused, whatever its name; nothing is saved', async () => {
    const id = (await newDestination('Bad photo')).body.destination.id;
    const res = await admin.post(`/api/v1/destinations/${id}/photos`).attach('photos', Buffer.from('%PDF-1.7 not an image'), 'sneaky.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/JPG or PNG/);
    expect(await prisma.photo.count({ where: { destinationId: id } })).toBe(0);
  });

  test('a photo can be deleted', async () => {
    const id = (await newDestination('Deletable')).body.destination.id;
    const up = await admin.post(`/api/v1/destinations/${id}/photos`).attach('photos', JPG, 'a.jpg').expect(201);
    const photoId = up.body.destination.photos[0].id;
    const del = await admin.delete(`/api/v1/destinations/${id}/photos/${photoId}`).expect(200);
    expect(del.body.destination.photos).toHaveLength(0);
    await request(app).get(`/api/v1/photos/${photoId}`).expect(404);
  });

  test('TC-CAT-01-02: an empty country gives "Country is required." and nothing is saved', async () => {
    const before = await prisma.destination.count();
    const res = await admin.post('/api/v1/destinations').send({ name: `Nowhere ${L}`, country: '  ', description: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.details.country).toEqual(['Country is required.']);
    expect(await prisma.destination.count()).toBe(before);
  });

  test('TC-CAT-01-03: edit, then archive; visitors no longer find it', async () => {
    const t = await f.trip({ name: 'Goreme' });
    await admin.patch(`/api/v1/destinations/${t.destination.id}`).send({ description: 'Updated' }).expect(200);
    const term = encodeURIComponent(`Goreme ${L}`);
    expect((await request(app).get(`/api/v1/search?destination=${term}`)).body.results).toHaveLength(1);
    await admin.post(`/api/v1/destinations/${t.destination.id}/archive`).expect(200);
    expect((await request(app).get(`/api/v1/search?destination=${term}`)).body.results).toHaveLength(0);
    const pub = await request(app).get('/api/v1/destinations').expect(200);
    expect(pub.body.destinations.some((d) => d.id === t.destination.id)).toBe(false);
  });

  test('visitors and agents cannot change the catalog', async () => {
    await request(app).post('/api/v1/destinations').send({ name: 'x', country: 'y', description: 'z' }).expect(401);
    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    await agent.post('/api/v1/destinations').send({ name: 'x', country: 'y', description: 'z' }).expect(403);
  });
});

describe('FR-CAT-02 packages', () => {
  test('TC-CAT-02-01: Cappadocia Balloon Weekend is listed at $540.00 per person', async () => {
    const dest = (await newDestination('Balloons')).body.destination;
    const res = await admin
      .post('/api/v1/packages')
      .send({ destinationId: dest.id, title: `Cappadocia Balloon Weekend ${L}`, description: 'Two nights', durationDays: 3, pricePerPerson: '540', includedServices: 'Hotel, balloon ride' })
      .expect(201);
    expect(res.body.package).toMatchObject({ pricePerPerson: '540.00', status: 'ACTIVE' });
    const list = await admin.get('/api/v1/admin/packages').expect(200);
    expect(list.body.packages.find((p) => p.id === res.body.package.id).pricePerPerson).toBe('540.00');
  });

  test('TC-CAT-02-02: duration 0, price -50 and an empty title are each rejected; nothing is saved', async () => {
    const dest = (await newDestination('Rejects')).body.destination;
    const base = { destinationId: dest.id, title: `Ok ${L}`, description: 'x', durationDays: 2, pricePerPerson: '100', includedServices: 'x' };
    const cases = [
      [{ durationDays: 0 }, 'durationDays', 'Duration must be at least 1 day.'],
      [{ pricePerPerson: -50 }, 'pricePerPerson', 'Price must be greater than 0.'],
      [{ title: '' }, 'title', 'Title is required.'],
    ];
    for (const [change, field, message] of cases) {
      const res = await admin.post('/api/v1/packages').send({ ...base, ...change });
      expect(res.status).toBe(400);
      expect(res.body.details[field]).toEqual([message]);
    }
    expect(await prisma.package.count({ where: { destinationId: dest.id } })).toBe(0);
  });

  test('a package needs an active destination', async () => {
    const dest = (await newDestination('Archived dest')).body.destination;
    await admin.post(`/api/v1/destinations/${dest.id}/archive`).expect(200);
    const res = await admin
      .post('/api/v1/packages')
      .send({ destinationId: dest.id, title: `Nope ${L}`, description: 'x', durationDays: 2, pricePerPerson: '100', includedServices: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.details.destinationId[0]).toMatch(/active destination/);
  });

  test('TC-CAT-02-03: archiving hides the package from search but the confirmed booking still shows in full', async () => {
    const t = await f.trip({ name: 'Antalya' });
    const rana = await f.customer();
    const b = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CONFIRMED', travelers: 2, total: 1780 });
    await admin.post(`/api/v1/packages/${t.pkg.id}/archive`).expect(200);
    const found = await request(app).get(`/api/v1/search?destination=${encodeURIComponent(`Antalya ${L}`)}`);
    expect(found.body.results).toHaveLength(0);
    await request(app).get(`/api/v1/packages/${t.pkg.id}`).expect(404);
    const asRana = await f.loggedIn(app, rana);
    const mine = await asRana.get(`/api/v1/bookings/${b.reference}`).expect(200);
    expect(mine.body.booking).toMatchObject({ status: 'CONFIRMED', totalPrice: '1780.00' });
    await admin.post(`/api/v1/packages/${t.pkg.id}/restore`).expect(200);
    expect((await request(app).get(`/api/v1/packages/${t.pkg.id}`)).status).toBe(200);
  });
});

describe('FR-CAT-03 departures', () => {
  test('TC-CAT-03-01: Istanbul Oct. 8 to 12, 2027 with 25 places shows 25 places left to admin and visitors', async () => {
    const t = await f.trip({ departures: [] });
    const res = await admin.post(`/api/v1/packages/${t.pkg.id}/departures`).send({ departureDate: '2027-10-08', returnDate: '2027-10-12', totalPlaces: 25 }).expect(201);
    expect(res.body.departure).toMatchObject({ departureDate: '2027-10-08', returnDate: '2027-10-12', totalPlaces: 25, placesLeft: 25, status: 'OPEN' });
    const adminView = await admin.get(`/api/v1/admin/packages/${t.pkg.id}`).expect(200);
    expect(adminView.body.package.departures[0].placesLeft).toBe(25);
    const pub = await request(app).get(`/api/v1/packages/${t.pkg.id}`).expect(200);
    expect(pub.body.package.departures[0].placesLeft).toBe(25);
  });

  test('TC-CAT-03-02: return before departure, 0 places and a past date are each rejected with the exact message', async () => {
    const t = await f.trip({ departures: [] });
    const url = `/api/v1/packages/${t.pkg.id}/departures`;
    const r1 = await admin.post(url).send({ departureDate: '2027-10-12', returnDate: '2027-10-08', totalPlaces: 10 });
    expect(r1.body.details.returnDate).toEqual(['The return date must be after the departure date.']);
    const r2 = await admin.post(url).send({ departureDate: '2027-10-08', returnDate: '2027-10-12', totalPlaces: 0 });
    expect(r2.body.details.totalPlaces).toEqual(['Places must be at least 1.']);
    const later = await moveClock('2027-11-01T09:00:00Z');
    const r3 = await later.post(url).send({ departureDate: '2027-10-08', returnDate: '2027-10-12', totalPlaces: 10 });
    expect(r3.body.details.departureDate).toEqual(['The departure date must be in the future.']);
    expect(await prisma.departure.count({ where: { packageId: t.pkg.id } })).toBe(0);
  });

  test('places cannot go below what is already held or confirmed', async () => {
    const t = await f.trip({ places: 10 });
    const c = await f.customer();
    await f.booking({ departure: t.departure, customerId: c.id, status: 'CONFIRMED', travelers: 3 });
    await f.booking({ departure: t.departure, customerId: c.id, status: 'PENDING', travelers: 2 });
    const res = await admin.patch(`/api/v1/departures/${t.departure.id}`).send({ totalPlaces: 4 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/5 places are already held or booked/);
    const ok = await admin.patch(`/api/v1/departures/${t.departure.id}`).send({ totalPlaces: 5 }).expect(200);
    expect(ok.body.departure.placesLeft).toBe(0);
  });
});

describe('FR-CAT-04 prices and promotions', () => {
  test('overlapping seasonal prices are refused; a discount of 0 or above 100% is refused', async () => {
    const t = await f.trip();
    const url = `/api/v1/packages/${t.pkg.id}/promotions`;
    await admin.post(url).send({ name: 'Summer', type: 'SEASONAL_PRICE', value: '990', startDate: '2027-07-01', endDate: '2027-08-31' }).expect(201);
    const overlap = await admin.post(url).send({ name: 'Late summer', type: 'SEASONAL_PRICE', value: '950', startDate: '2027-08-15', endDate: '2027-09-15' });
    expect(overlap.status).toBe(400);
    expect(overlap.body.details.startDate[0]).toMatch(/overlaps/);
    const tooBig = await admin.post(url).send({ name: 'Free', type: 'DISCOUNT', value: '150', startDate: '2027-01-01', endDate: '2027-01-31' });
    expect(tooBig.body.details.value).toEqual(['A discount must be between 1 and 100%.']);
  });

  test('TC-CAT-04-03: after booking, deleting the promotion and raising the price leaves the booking unchanged', async () => {
    const admin = await moveClock('2027-03-01T08:00:00Z');
    const t = await f.trip({ price: 650 });
    const promo = await admin
      .post(`/api/v1/packages/${t.pkg.id}/promotions`)
      .send({ name: 'Early Bird', type: 'DISCOUNT', value: '15', startDate: '2027-03-01', endDate: '2027-03-31' })
      .expect(201);
    const rana = await f.customer();
    const asRana = await f.loggedIn(app, rana);
    const traveler = (name) => ({ fullName: name, dateOfBirth: '1990-05-01', passportNo: 'LR1048372', passportExpiry: '2030-01-01' });
    const created = await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Rana Khoury'), traveler('Jad Khoury')] }).expect(201);
    expect(created.body.booking.totalPrice).toBe('1105.00');

    await admin.delete(`/api/v1/promotions/${promo.body.promotion.id}`).expect(204);
    await admin.patch(`/api/v1/packages/${t.pkg.id}`).send({ pricePerPerson: '800' }).expect(200);
    const after = await asRana.get(`/api/v1/bookings/${created.body.booking.reference}`).expect(200);
    expect(after.body.booking).toMatchObject({ totalPrice: '1105.00', pricePerPerson: '552.50' });
    const priceEvent = events.find((e) => e.entity === 'package' && e.entityId === t.pkg.id && e.price);
    expect(priceEvent.price).toEqual({ from: '650.00', to: '800.00' });
  });
});
