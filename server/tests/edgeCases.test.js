// Edge cases across the In Review tickets, through the real API and the bbtms_test database.
// Each test names its ticket. Complements the module tests with the corners they do not reach:
// boundaries at the exact millisecond, tampered ids, repeated requests, mismatched currencies.
const request = require('supertest');
const Stripe = require('stripe');
const { createApp } = require('../src/app');
const prisma = require('../src/lib/prisma');
const clock = require('../src/lib/clock');
const env = require('../src/config/env');
const gateway = require('../src/adapters/paymentGateway');
const { fixtures } = require('./fixtures');

const app = createApp();
const f = fixtures('edgecase');
const stripe = new Stripe('sk_test_signing_only');

const traveler = (fullName, over = {}) => ({ fullName, dateOfBirth: '1990-05-01', passportNo: 'LR1048372', passportExpiry: '2030-01-01', ...over });
const statusOf = async (id) => (await prisma.booking.findUnique({ where: { id } })).status;

function webhook(type, object) {
  const payload = JSON.stringify({ id: `evt_${Date.now()}_${Math.random()}`, object: 'event', type, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
  return request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('stripe-signature', header).send(payload);
}
const paidSession = (b, over = {}) => ({
  id: `cs_test_${b.reference}`,
  payment_status: 'paid',
  payment_intent: `pi_${b.reference}_${Math.random().toString(36).slice(2, 8)}`,
  amount_total: Math.round(Number(b.totalPrice) * 100),
  currency: 'usd',
  metadata: { bookingReference: b.reference },
  ...over,
});

let rana;
let karim;
let nour;
beforeAll(async () => {
  await f.cleanup();
  rana = await f.customer({ fullName: 'Rana Khoury' });
  karim = await f.customer({ fullName: 'Karim Haddad' });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh' });
});
afterEach(() => {
  clock.reset();
  jest.restoreAllMocks();
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('booking creation edges (KAN-35, KAN-37, KAN-41)', () => {
  test('booking the very last place works; the next person is told the departure is full', async () => {
    const t = await f.trip({ places: 2 });
    const asRana = await f.loggedIn(app, rana);
    await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Rana Khoury'), traveler('Sami Khoury')] }).expect(201);
    const asKarim = await f.loggedIn(app, karim);
    const full = await asKarim.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('Karim Haddad')] }).expect(409);
    expect(full.body.error).toBe('This departure is full. Choose another date.');
    expect(full.body.details).toMatchObject({ code: 'NOT_ENOUGH_PLACES', placesLeft: 0 });
  });

  test('"1 place is" is singular', async () => {
    const t = await f.trip({ places: 1 });
    const asRana = await f.loggedIn(app, rana);
    const res = await asRana.post('/api/v1/bookings').send({ departureId: t.departure.id, travelers: [traveler('A Test'), traveler('B Test')] }).expect(409);
    expect(res.body.error).toBe('Only 1 place is left on this departure.');
  });

  test('a departure leaving today cannot be booked; tomorrow can', async () => {
    const t = await f.trip({ departures: [['2027-06-12', '2027-06-16'], ['2027-06-13', '2027-06-17']] });
    clock.setNow('2027-06-12T06:00:00Z'); // 09:00 in Beirut on Jun. 12
    const asRana = await f.loggedIn(app, rana);
    await asRana.post('/api/v1/bookings').send({ departureId: t.departures[0].id, travelers: [traveler('Rana Khoury')] }).expect(409);
    await asRana.post('/api/v1/bookings').send({ departureId: t.departures[1].id, travelers: [traveler('Rana Khoury')] }).expect(201);
  });

  test('a customer cannot book for someone else by sending customerId', async () => {
    const t = await f.trip();
    const asRana = await f.loggedIn(app, rana);
    const res = await asRana.post('/api/v1/bookings').send({ customerId: karim.id, departureId: t.departure.id, travelers: [traveler('Rana Khoury')] }).expect(201);
    const row = await prisma.booking.findUnique({ where: { reference: res.body.booking.reference } });
    expect(row.customerId).toBe(rana.id);
  });

  test('an agent cannot book for a deactivated customer (KAN-41)', async () => {
    const t = await f.trip();
    const closed = await f.customer({ fullName: 'Closed Account', status: 'DEACTIVATED' });
    const asNour = await f.loggedIn(app, nour);
    const res = await asNour.post('/api/v1/bookings').send({ customerId: closed.id, departureId: t.departure.id, travelers: [traveler('Closed Account')] }).expect(409);
    expect(res.body.error).toBe('This customer account is deactivated, so it cannot get new bookings.');
  });

  test('a departure that does not exist is 404, not 500', async () => {
    const asRana = await f.loggedIn(app, rana);
    await asRana.post('/api/v1/bookings').send({ departureId: 999999999, travelers: [traveler('Rana Khoury')] }).expect(404);
  });
});

describe('hold boundaries (KAN-37, KAN-42, KAN-48)', () => {
  test('places are freed the very millisecond the hold ends, and the office payment is refused at that moment', async () => {
    const t = await f.trip({ places: 1 });
    const holdUntil = new Date('2027-03-01T09:15:00.000Z');
    const b = await f.booking({ departure: t.departure, customerId: karim.id, total: 650, holdUntil });
    const left = async () => (await request(app).get(`/api/v1/departures/${t.departure.id}`).expect(200)).body;

    clock.setNow('2027-03-01T09:14:59.000Z');
    expect((await left()).departure?.placesLeft ?? (await left()).placesLeft).toBe(0);

    clock.setNow(holdUntil.toISOString());
    expect((await left()).departure?.placesLeft ?? (await left()).placesLeft).toBe(1);
    const asNour = await f.loggedIn(app, nour);
    const res = await asNour.post('/api/v1/payments/office').send({ reference: b.reference, amount: '650', method: 'CASH', paidOn: '2027-03-01', receiptNo: 'R-1' }).expect(409);
    expect(res.body.details).toMatchObject({ code: 'HOLD_ENDED' });
    expect(await statusOf(b.id)).toBe('PENDING');
  });
});

describe('traveler change tampering (KAN-39)', () => {
  async function twoTravelerBooking() {
    const t = await f.trip({ departures: [['2027-07-03', '2027-07-08']] });
    const b = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CONFIRMED', travelers: 2, total: 1300 });
    const ids = (await prisma.traveler.findMany({ where: { bookingId: b.id }, orderBy: { id: 'asc' } })).map((x) => x.id);
    return { b, ids };
  }

  test('the same traveler twice is refused (it would silently drop the other one)', async () => {
    const { b, ids } = await twoTravelerBooking();
    clock.setNow('2027-03-01T09:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    const res = await asRana
      .patch(`/api/v1/bookings/${b.reference}/travelers`)
      .send({ travelers: [{ ...traveler('A Test'), id: ids[0] }, { ...traveler('B Test'), id: ids[0] }] })
      .expect(400);
    expect(res.body.error).toBe('These travelers do not belong to this booking. Refresh the page and try again.');
  });

  test('a traveler id from another booking is refused and that traveler is untouched', async () => {
    const mine = await twoTravelerBooking();
    const theirs = await f.trip({ departures: [['2027-07-03', '2027-07-08']] });
    const other = await f.booking({ departure: theirs.departure, customerId: karim.id, status: 'CONFIRMED', travelers: 1 });
    const otherTraveler = await prisma.traveler.findFirst({ where: { bookingId: other.id } });
    clock.setNow('2027-03-01T09:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    await asRana
      .patch(`/api/v1/bookings/${mine.b.reference}/travelers`)
      .send({ travelers: [{ ...traveler('A Test'), id: mine.ids[0] }, { ...traveler('Hacked Name'), id: otherTraveler.id }] })
      .expect(400);
    expect((await prisma.traveler.findUnique({ where: { id: otherTraveler.id } })).fullName).toBe(otherTraveler.fullName);
  });

  test('a customer gets 404 for someone else\'s booking, even with valid traveler ids', async () => {
    const { b, ids } = await twoTravelerBooking();
    clock.setNow('2027-03-01T09:00:00Z');
    const asKarim = await f.loggedIn(app, karim);
    await asKarim.patch(`/api/v1/bookings/${b.reference}/travelers`).send({ travelers: ids.map((id) => ({ ...traveler('X Test'), id })) }).expect(404);
  });

  test('an agent is held to the same 7-day cut-off, without "call the agency"', async () => {
    const { b, ids } = await twoTravelerBooking();
    clock.setNow('2027-06-27T09:00:00Z'); // 6 days before Jul. 3
    const asNour = await f.loggedIn(app, nour);
    const res = await asNour.patch(`/api/v1/bookings/${b.reference}/travelers`).send({ travelers: ids.map((id) => ({ ...traveler('X Test'), id })) }).expect(409);
    expect(res.body.error).toBe('Traveler details can be changed until 7 days before departure.');
  });

  test('an expired or cancelled booking cannot change travelers', async () => {
    const t = await f.trip({ departures: [['2027-07-03', '2027-07-08']] });
    clock.setNow('2027-03-01T09:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    const ended = await f.booking({ departure: t.departure, customerId: rana.id, holdUntil: new Date('2027-03-01T08:00:00Z') });
    const endedId = (await prisma.traveler.findFirst({ where: { bookingId: ended.id } })).id;
    expect((await asRana.patch(`/api/v1/bookings/${ended.reference}/travelers`).send({ travelers: [{ ...traveler('X Test'), id: endedId }] }).expect(409)).body.error).toBe(
      'The time to pay for this booking has ended, so it can no longer change.',
    );
    const cancelled = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CANCELLED' });
    const cId = (await prisma.traveler.findFirst({ where: { bookingId: cancelled.id } })).id;
    expect((await asRana.patch(`/api/v1/bookings/${cancelled.reference}/travelers`).send({ travelers: [{ ...traveler('X Test'), id: cId }] }).expect(409)).body.error).toBe(
      'This booking is cancelled, so its travelers can no longer change.',
    );
  });
});

describe('cancellation edges (KAN-40, KAN-49)', () => {
  test('the day before departure can still be cancelled (0% refund); the departure day cannot', async () => {
    const t = await f.trip({ departures: [['2027-06-12', '2027-06-16']] });
    const a =await f.booking({ departure: t.departure, customerId: rana.id, status: 'CONFIRMED' });
    const c = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CONFIRMED' });

    clock.setNow('2027-06-11T09:00:00Z');
    const asRanaLate = await f.loggedIn(app, rana);
    const quote = await asRanaLate.get(`/api/v1/bookings/${a.reference}/refund-quote`).expect(200);
    expect(quote.body.quote ?? quote.body).toMatchObject({ daysBefore: 1, percent: 0, refundAmount: '0.00' });
    await asRanaLate.post(`/api/v1/bookings/${a.reference}/cancel`).send({ reason: 'Sick' }).expect(200);

    clock.setNow('2027-06-12T09:00:00Z');
    const asRanaDay = await f.loggedIn(app, rana);
    const res = await asRanaDay.post(`/api/v1/bookings/${c.reference}/cancel`).send({ reason: 'Sick' }).expect(409);
    expect(res.body.error).toBe('This trip has already started, so the booking can no longer be cancelled.');
  });

  test('two cancellations at the same moment: exactly one wins and only one refund is started', async () => {
    const t = await f.trip({ departures: [['2027-07-03', '2027-07-08']] });
    const b = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CONFIRMED', total: 1000 });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 1000, receiptNo: 'R-9' } });
    clock.setNow('2027-03-01T09:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    const asNour = await f.loggedIn(app, nour);
    const results = await Promise.all([
      asRana.post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' }),
      asNour.post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Customer called' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.payment.count({ where: { bookingId: b.id, type: 'REFUND' } })).toBe(1);
    expect(await statusOf(b.id)).toBe('CANCELLED');
  });

  test('two agents completing the same cash refund at once: one succeeds, one gets 409', async () => {
    const t = await f.trip({ departures: [['2027-07-03', '2027-07-08']] });
    const b = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CANCELLED', total: 1000 });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 1000, receiptNo: 'R-10' } });
    const refund = await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: 'CASH', amount: 900, refundStatus: 'PENDING', reason: 'x' } });
    const nour2 = await f.staff('AGENT', { fullName: 'Second Agent' });
    clock.setNow('2027-03-01T09:00:00Z'); // before logging in: the idle timer follows the clock
    const [a, c] = [await f.loggedIn(app, nour), await f.loggedIn(app, nour2)];
    const body = { paidOn: '2027-03-01', receiptNo: 'RF-1' };
    const results = await Promise.all([a.post(`/api/v1/payments/refunds/${refund.id}/complete`).send(body), c.post(`/api/v1/payments/refunds/${refund.id}/complete`).send(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await statusOf(b.id)).toBe('REFUNDED');
  });
});

describe('webhook edges (KAN-45, KAN-46, KAN-47)', () => {
  test('the right number of cents in the wrong currency does not confirm; it is refunded', async () => {
    const t = await f.trip();
    const b = await f.booking({ departure: t.departure, customerId: rana.id, total: 650, holdUntil: new Date(Date.now() + 3_600_000) });
    const refund = jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_${b.reference}`, status: 'succeeded' });
    await webhook('checkout.session.completed', paidSession(b, { currency: 'eur' })).expect(200);
    expect(await statusOf(b.id)).toBe('PENDING');
    expect(refund).toHaveBeenCalledWith(expect.stringMatching(/^pi_/), 65000);
    const rows = await prisma.payment.findMany({ where: { bookingId: b.id }, orderBy: { id: 'asc' } });
    expect(rows.map((r) => [r.type, r.currency, r.amount.toFixed(2)])).toEqual([
      ['PAYMENT', 'EUR', '650.00'],
      ['REFUND', 'EUR', '650.00'],
    ]);
  });

  test('a payment arriving for a cancelled booking is refunded and the booking stays cancelled', async () => {
    const t = await f.trip();
    const b = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CANCELLED', total: 650 });
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_${b.reference}`, status: 'succeeded' });
    await webhook('checkout.session.completed', paidSession(b)).expect(200);
    expect(await statusOf(b.id)).toBe('CANCELLED');
    expect(await prisma.payment.count({ where: { bookingId: b.id, type: 'REFUND' } })).toBe(1);
  });

  test('a paid session without a booking reference is acknowledged and changes nothing', async () => {
    const before = await prisma.payment.count();
    await webhook('checkout.session.completed', { id: 'cs_x', payment_status: 'paid', payment_intent: 'pi_nometa', amount_total: 100, currency: 'usd', metadata: {} }).expect(200);
    expect(await prisma.payment.count()).toBe(before);
  });

  test('an event type we do not use is acknowledged and ignored', async () => {
    await webhook('customer.created', { id: 'cus_1' }).expect(200);
  });

  test('a refund update for a refund we never made is ignored', async () => {
    await webhook('refund.updated', { id: 're_unknown_123', status: 'succeeded' }).expect(200);
  });
});

describe('customer search edges (KAN-54)', () => {
  test('% and _ are letters, not wildcards; a search with no letters or digits finds nothing odd', async () => {
    const asNour = await f.loggedIn(app, nour);
    const pct = await asNour.get('/api/v1/customers').query({ search: '%' }).expect(200);
    expect(pct.body.customers.filter((c) => c.email.endsWith(f.domain))).toEqual([]);
    const under = await asNour.get('/api/v1/customers').query({ search: '_' }).expect(200);
    expect(under.body.customers.filter((c) => c.email.endsWith(f.domain))).toEqual([]);
  });

  test('upper-case and surrounding spaces do not matter', async () => {
    const asNour = await f.loggedIn(app, nour);
    const res = await asNour.get('/api/v1/customers').query({ search: '  KHOURY ' }).expect(200);
    expect(res.body.customers.map((c) => c.id)).toContain(rana.id);
  });
});
