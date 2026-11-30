// FR-BKG-05 My Bookings and traveler changes, FR-BKG-06 cancel with refund, FR-BKG-07 agent bookings,
// FR-BKG-08 expire holds, FR-BKG-09 complete trips. Runs against the local bbtms_test database.
// The staging clock is moved for every date rule; sessions are opened after moving it (the idle timer follows it).
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const gateway = require('../../../adapters/paymentGateway');
const { Events, on } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');
const { calculateRefund } = require('../refund');
const { DEFAULT_RULES } = require('../../m11-admin/service');
const service = require('../service');

const app = createApp();
const f = fixtures('m04life');

const events = [];
for (const name of [Events.BOOKING_TRAVELERS_CHANGED, Events.BOOKING_STATUS_CHANGED, Events.BOOKING_CREATED, Events.REFUND_STARTED]) {
  on(name, (p) => events.push({ name, ...p }));
}
const eventsFor = (name, reference) => events.filter((e) => e.name === name && e.reference === reference);

const traveler = (fullName, over = {}) => ({ fullName, dateOfBirth: '1990-05-01', passportNo: 'LR1048372', passportExpiry: '2030-01-01', ...over });
const statusOf = async (id) => (await prisma.booking.findUnique({ where: { id } })).status;
const later = (iso) => new Date(new Date(iso).getTime() + 365 * 86_400_000); // a hold that has not ended

// A paid, confirmed booking: the booking row plus its payment row.
async function paidBooking({ departure, customerId, total = 1300, travelers = 2, method = 'CARD', channel = 'ONLINE', createdByStaffId = null }) {
  const b = await f.booking({ departure, customerId, status: 'CONFIRMED', travelers, total, channel, createdByStaffId, holdUntil: new Date('2027-01-01T00:00:00Z') });
  await prisma.payment.create({
    data: { bookingId: b.id, type: 'PAYMENT', method, amount: total, gatewayTxnId: method === 'CARD' ? `pi_${b.reference}` : null, receiptNo: method === 'CARD' ? null : 'R-2027-0154' },
  });
  return b;
}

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

describe('FR-BKG-06 refund calculation (Table 20)', () => {
  const quote = (today) => calculateRefund({ amountPaid: '1300.00', departureDate: '2027-06-12', today, rules: DEFAULT_RULES });
  test('TC-BKG-06-01: on Mar. 1 for Jun. 12 the refund is $1,170.00 (90%)', () => {
    expect(quote('2027-03-01')).toEqual({ amountPaid: '1300.00', daysBefore: 103, percent: 90, refundAmount: '1170.00' });
  });
  test('TC-BKG-06-02: the 30 / 29 / 15 / 14-day edges', () => {
    expect(quote('2027-05-13')).toMatchObject({ daysBefore: 30, percent: 90, refundAmount: '1170.00' });
    expect(quote('2027-05-14')).toMatchObject({ daysBefore: 29, percent: 50, refundAmount: '650.00' });
    expect(quote('2027-05-28')).toMatchObject({ daysBefore: 15, percent: 50, refundAmount: '650.00' });
    expect(quote('2027-05-29')).toMatchObject({ daysBefore: 14, percent: 0, refundAmount: '0.00' });
  });
  test('rounds half up to cents; nothing paid gives nothing back', () => {
    expect(calculateRefund({ amountPaid: '0.05', departureDate: '2027-06-12', today: '2027-05-14', rules: DEFAULT_RULES }).refundAmount).toBe('0.03');
    expect(calculateRefund({ amountPaid: '0', departureDate: '2027-06-12', today: '2027-03-01', rules: DEFAULT_RULES }).refundAmount).toBe('0.00');
  });
});

describe('FR-BKG-05 My Bookings', () => {
  test('TC-BKG-05-01: a customer sees only their own bookings, newest first, every status', async () => {
    const t = await f.trip({ places: 30 });
    const first = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CANCELLED' });
    const second = await paidBooking({ departure: t.departure, customerId: rana.id });
    await f.booking({ departure: t.departure, customerId: karim.id });
    const asRana = await f.loggedIn(app, rana);
    const res = await asRana.get('/api/v1/bookings').expect(200);
    const refs = res.body.bookings.map((b) => b.reference);
    expect(refs.indexOf(second.reference)).toBeLessThan(refs.indexOf(first.reference));
    expect(refs).toHaveLength(2);
    expect(res.body.bookings[0]).toMatchObject({ status: 'CONFIRMED', travelers: 2, totalPrice: '1300.00', departure: { departureDate: '2027-06-12' } });
  });

  test('the booking page lists payments, what was paid, and what the customer may do', async () => {
    const t = await f.trip();
    const b = await paidBooking({ departure: t.departure, customerId: rana.id });
    clock.setNow('2027-03-01T10:00:00Z');
    const res = await (await f.loggedIn(app, rana)).get(`/api/v1/bookings/${b.reference}`).expect(200);
    expect(res.body.booking).toMatchObject({ amountPaid: '1300.00', canCancel: true, canEditTravelers: true, daysBefore: 103 });
    expect(res.body.booking.payments).toEqual([expect.objectContaining({ type: 'PAYMENT', method: 'CARD', amount: '1300.00', transactionId: `pi_${b.reference}` })]);
    expect(res.body.booking.customer).toBeUndefined(); // only staff see the customer block
  });
});

describe('FR-BKG-05 traveler changes until 7 days before departure', () => {
  let t;
  let b;
  const change = async (when, body) => {
    clock.setNow(when);
    const asRana = await f.loggedIn(app, rana);
    const current = (await asRana.get(`/api/v1/bookings/${b.reference}`)).body.booking.travelers;
    return asRana.patch(`/api/v1/bookings/${b.reference}/travelers`).send(body ?? { travelers: current.map((x) => ({ ...traveler(x.fullName, { passportNo: 'NP7654321' }), id: x.id })) });
  };
  beforeAll(async () => {
    t = await f.trip({ places: 30 });
    b = await paidBooking({ departure: t.departure, customerId: rana.id });
  });

  test('TC-BKG-05-02: on Jun. 4 (8 days before) the new passport is saved and logged with the user', async () => {
    const res = await change('2027-06-04T09:00:00Z');
    expect(res.status).toBe(200);
    expect(res.body.booking.travelers.map((x) => x.passportNo)).toEqual(['**321', '**321']);
    expect(eventsFor(Events.BOOKING_TRAVELERS_CHANGED, b.reference)[0].actor).toMatchObject({ kind: 'CUSTOMER', id: rana.id });
  });

  test('TC-BKG-05-03: Jun. 5 (7 days before) is allowed; Jun. 6 gives 409 and the page hides the button', async () => {
    expect((await change('2027-06-05T09:00:00Z')).status).toBe(200);
    const res = await change('2027-06-06T09:00:00Z');
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Traveler details can be changed until 7 days before departure. Please call the agency.');
    const page = await (await f.loggedIn(app, rana)).get(`/api/v1/bookings/${b.reference}`);
    expect(page.body.booking.canEditTravelers).toBe(false);
  });

  test('TC-BKG-05-04: 3 travelers for a 2-traveler booking gives 400 and the booking keeps 2', async () => {
    clock.setNow('2027-03-01T09:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    const current = (await asRana.get(`/api/v1/bookings/${b.reference}`)).body.booking.travelers;
    const three = [...current.map((x) => ({ ...traveler(x.fullName), id: x.id })), { ...traveler('Extra Person'), id: 999999 }];
    const res = await asRana.patch(`/api/v1/bookings/${b.reference}/travelers`).send({ travelers: three }).expect(400);
    expect(res.body.error).toBe('The number of travelers cannot be changed. Cancel and book again.');
    expect(await prisma.traveler.count({ where: { bookingId: b.id } })).toBe(2);
  });

  test("another customer's booking is 404; the passport check runs again", async () => {
    clock.setNow('2027-03-01T09:00:00Z');
    const asKarim = await f.loggedIn(app, karim);
    await asKarim.patch(`/api/v1/bookings/${b.reference}/travelers`).send({ travelers: [{ ...traveler('Xavier Test'), id: 1 }] }).expect(404);
    const asRana = await f.loggedIn(app, rana);
    const current = (await asRana.get(`/api/v1/bookings/${b.reference}`)).body.booking.travelers;
    const res = await asRana
      .patch(`/api/v1/bookings/${b.reference}/travelers`)
      .send({ travelers: current.map((x) => ({ ...traveler(x.fullName, { passportExpiry: '2027-06-15' }), id: x.id })) })
      .expect(400);
    expect(res.body.error).toMatch(/expires before the return date \(Jun 16, 2027\)/);
  });
});

describe('FR-BKG-06 cancel a booking', () => {
  test('TC-BKG-06-01: the quote shows $1,170.00; confirming cancels, frees the places and starts a $1,170 card refund', async () => {
    const t = await f.trip({ places: 30 });
    const b = await paidBooking({ departure: t.departure, customerId: rana.id });
    const refund = jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_${b.reference}`, status: 'pending' });
    clock.setNow('2027-03-01T10:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    const quote = await asRana.get(`/api/v1/bookings/${b.reference}/refund-quote`).expect(200);
    expect(quote.body.quote).toEqual({ amountPaid: '1300.00', daysBefore: 103, percent: 90, refundAmount: '1170.00' });
    expect(await statusOf(b.id)).toBe('CONFIRMED'); // looking at the quote changes nothing

    expect((await service.placesLeft([t.departure.id])).get(t.departure.id)).toBe(28);
    const res = await asRana.post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' }).expect(200);
    expect(res.body.message).toBe('The booking is cancelled. A refund of $1,170.00 (90% of $1,300.00) will be paid to the card used for payment.');
    expect(res.body.booking).toMatchObject({ status: 'CANCELLED', cancelReason: 'Change of plans' });
    expect(res.body.refund).toMatchObject({ type: 'REFUND', method: 'CARD', amount: '1170.00', refundStatus: 'PENDING', reason: 'Change of plans' });
    expect(refund).toHaveBeenCalledWith(`pi_${b.reference}`, 117000);
    expect((await service.placesLeft([t.departure.id])).get(t.departure.id)).toBe(30);
  });

  test('a card refund the gateway confirms at once makes the booking REFUNDED (TC-BKG-10-01)', async () => {
    const t = await f.trip();
    const b = await paidBooking({ departure: t.departure, customerId: rana.id });
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_${b.reference}`, status: 'succeeded' });
    clock.setNow('2027-03-01T10:00:00Z');
    await (await f.loggedIn(app, rana)).post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' }).expect(200);
    expect(await statusOf(b.id)).toBe('REFUNDED');
    expect(eventsFor(Events.BOOKING_STATUS_CHANGED, b.reference).map((e) => e.to)).toEqual(['CANCELLED', 'REFUNDED']);
  });

  test('TC-BKG-06-03: 11 days before, the booking is cancelled with no refund record', async () => {
    const t = await f.trip();
    const b = await paidBooking({ departure: t.departure, customerId: rana.id });
    const refund = jest.spyOn(gateway, 'refund');
    clock.setNow('2027-06-01T10:00:00Z');
    const res = await (await f.loggedIn(app, rana)).post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Ill' }).expect(200);
    expect(res.body.refund).toBeNull();
    expect(res.body.message).toMatch(/no refund is due 11 days before departure/);
    expect(await prisma.payment.count({ where: { bookingId: b.id, type: 'REFUND' } })).toBe(0);
    expect(refund).not.toHaveBeenCalled();
  });

  test('TC-BKG-06-04: an unpaid booking shows $0 and frees its places; completed is refused; someone else gets 404', async () => {
    const t = await f.trip({ places: 30 });
    clock.setNow('2027-03-01T10:00:00Z');
    const pending = await f.booking({ departure: t.departure, customerId: rana.id, travelers: 2, holdUntil: later('2027-03-01') });
    const done = await f.booking({ departure: t.departure, customerId: rana.id, status: 'COMPLETED' });
    const asRana = await f.loggedIn(app, rana);
    expect((await asRana.get(`/api/v1/bookings/${pending.reference}/refund-quote`)).body.quote).toMatchObject({ amountPaid: '0.00', refundAmount: '0.00' });
    const res = await asRana.post(`/api/v1/bookings/${pending.reference}/cancel`).send({ reason: 'Wrong dates' }).expect(200);
    expect(res.body.message).toBe('The booking is cancelled. Nothing was paid, so there is no refund.');
    expect((await service.placesLeft([t.departure.id])).get(t.departure.id)).toBe(30);
    await asRana.post(`/api/v1/bookings/${done.reference}/cancel`).send({ reason: 'Too late' }).expect(409);
    const theirs = await f.booking({ departure: t.departure, customerId: karim.id, holdUntil: later('2027-03-01') });
    await asRana.post(`/api/v1/bookings/${theirs.reference}/cancel`).send({ reason: 'Not mine' }).expect(404);
    await asRana.post(`/api/v1/bookings/${theirs.reference}/cancel`).send({ reason: '' }).expect(400);
  });

  test('a trip that has started can no longer be cancelled', async () => {
    const t = await f.trip();
    const b = await paidBooking({ departure: t.departure, customerId: rana.id });
    clock.setNow('2027-06-12T10:00:00Z');
    const res = await (await f.loggedIn(app, rana)).post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Late' }).expect(409);
    expect(res.body.error).toBe('This trip has already started, so the booking can no longer be cancelled.');
  });
});

describe('FR-BKG-07 agent bookings', () => {
  test('TC-BKG-07-01: Nour books for Karim; the hold is 24 hours and "Created by" shows Nour', async () => {
    const t = await f.trip({ price: 890, departures: [['2027-07-03', '2027-07-08']] });
    clock.setNow('2027-03-01T09:00:00Z');
    const asNour = await f.loggedIn(app, nour);
    const res = await asNour
      .post('/api/v1/bookings')
      .send({ customerId: karim.id, departureId: t.departure.id, travelers: [traveler('Karim Haddad')] })
      .expect(201);
    expect(res.body.message).toMatch(/held for 24 hours/);
    expect(Math.abs(new Date(res.body.booking.holdUntil) - Date.parse('2027-03-02T09:00:00Z'))).toBeLessThan(60_000);
    const page = await asNour.get(`/api/v1/bookings/${res.body.booking.reference}`).expect(200);
    expect(page.body.booking).toMatchObject({ channel: 'AGENT', createdBy: 'Nour Saleh', customer: { id: karim.id, fullName: 'Karim Haddad' } });
    expect(page.body.booking.travelers[0].passportNo).toBe('LR1048372'); // staff see the full number
    expect(eventsFor(Events.BOOKING_CREATED, res.body.booking.reference)[0].actor).toMatchObject({ kind: 'STAFF', id: nour.id });
    // Karim sees it in his own list.
    const mine = await (await f.loggedIn(app, karim)).get('/api/v1/bookings').expect(200);
    expect(mine.body.bookings.map((b) => b.reference)).toContain(res.body.booking.reference);
  });

  test('TC-BKG-07-02: the same checks as online (passport, places, 10 travelers); an unknown customer is 404', async () => {
    const t = await f.trip({ departures: [['2027-07-03', '2027-07-08', 2]] });
    clock.setNow('2027-03-01T09:00:00Z');
    const asNour = await f.loggedIn(app, nour);
    const send = (body) => asNour.post('/api/v1/bookings').send({ customerId: karim.id, departureId: t.departure.id, ...body });
    expect((await send({ travelers: [traveler('Amal Test', { passportExpiry: '2027-07-07' })] }).expect(400)).body.error).toMatch(/expires before the return date/);
    expect((await send({ travelers: [traveler('Amal Test'), traveler('Bilal Test'), traveler('Carla Test')] }).expect(409)).body.error).toBe('Only 2 places are left on this departure.');
    await send({ travelers: Array.from({ length: 10 }, (_, i) => traveler(`Traveler ${i}`)) }).expect(400);
    await send({ customerId: 99999999, travelers: [traveler('Amal Test')] }).expect(404);
  });

  test('TC-BKG-07-03: the agent changes a passport, then cancels: a $801 cash refund is pending, both actions show Nour', async () => {
    const t = await f.trip({ price: 890, departures: [['2027-07-03', '2027-07-08']] });
    const b = await paidBooking({ departure: t.departure, customerId: karim.id, total: 890, travelers: 1, method: 'CASH', channel: 'AGENT', createdByStaffId: nour.id });
    clock.setNow('2027-03-01T09:00:00Z');
    const asNour = await f.loggedIn(app, nour);
    const current = (await asNour.get(`/api/v1/bookings/${b.reference}`)).body.booking.travelers;
    await asNour.patch(`/api/v1/bookings/${b.reference}/travelers`).send({ travelers: [{ ...traveler('Karim Haddad', { passportNo: 'NP1112223' }), id: current[0].id }] }).expect(200);
    const res = await asNour.post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Customer asked by phone' }).expect(200);
    expect(res.body.refund).toMatchObject({ method: 'CASH', amount: '801.00', refundStatus: 'PENDING', recordedBy: 'Nour Saleh' });
    expect(res.body.message).toMatch(/\$801\.00 \(90% of \$890\.00\) will be paid in cash at the agency/);
    expect(eventsFor(Events.BOOKING_TRAVELERS_CHANGED, b.reference)[0].actor).toMatchObject({ kind: 'STAFF', id: nour.id });
    expect(eventsFor(Events.BOOKING_STATUS_CHANGED, b.reference).at(-1)).toMatchObject({ to: 'CANCELLED', actor: { kind: 'STAFF', id: nour.id } });
  });

  test('staff find bookings by reference or by customer name; customers cannot use the staff filters', async () => {
    const t = await f.trip();
    const b = await f.booking({ departure: t.departure, customerId: karim.id });
    const asNour = await f.loggedIn(app, nour);
    const byRef = await asNour.get(`/api/v1/bookings?q=${b.reference.toLowerCase()}`).expect(200);
    expect(byRef.body.bookings.map((x) => x.reference)).toContain(b.reference);
    const byName = await asNour.get('/api/v1/bookings?q=karim%20hadd').expect(200);
    expect(byName.body.bookings.every((x) => x.customer.fullName === 'Karim Haddad')).toBe(true);
    expect(byName.body.bookings.length).toBeGreaterThan(0);
    const asRana = await f.loggedIn(app, rana);
    const mine = await asRana.get(`/api/v1/bookings?customerId=${karim.id}`).expect(200);
    expect(mine.body.bookings.some((x) => x.reference === b.reference)).toBe(false);
  });
});

describe('FR-BKG-08 expire unpaid bookings when the hold ends', () => {
  test('TC-BKG-08-01: still PENDING a minute before the hold ends, EXPIRED a minute after, logged as System', async () => {
    const t = await f.trip({ places: 30 });
    const b = await f.booking({ departure: t.departure, customerId: rana.id, travelers: 2, holdUntil: new Date('2027-03-01T10:15:00Z') });
    clock.setNow('2027-03-01T10:14:00Z');
    await service.expireHolds();
    expect(await statusOf(b.id)).toBe('PENDING');
    clock.setNow('2027-03-01T10:16:00Z');
    await service.expireHolds();
    expect(await statusOf(b.id)).toBe('EXPIRED');
    expect((await service.placesLeft([t.departure.id])).get(t.departure.id)).toBe(30);
    expect(eventsFor(Events.BOOKING_STATUS_CHANGED, b.reference)[0]).toMatchObject({ from: 'PENDING', to: 'EXPIRED', actor: { kind: 'SYSTEM', name: 'System' } });
  });

  test('TC-BKG-08-03: a booking paid in time stays CONFIRMED when the job runs', async () => {
    const t = await f.trip();
    const b = await paidBooking({ departure: t.departure, customerId: rana.id });
    clock.setNow('2027-03-01T10:20:00Z');
    await service.expireHolds();
    expect(await statusOf(b.id)).toBe('CONFIRMED');
  });
});

describe('FR-BKG-09 complete bookings the day after return', () => {
  test('TC-BKG-09-01/02: CONFIRMED becomes COMPLETED at 00:05 on Jun. 17 (agency time); other statuses stay', async () => {
    const t = await f.trip({ departures: [['2027-06-12', '2027-06-16']] });
    const confirmed = await paidBooking({ departure: t.departure, customerId: rana.id });
    const cancelled = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CANCELLED' });
    const expired = await f.booking({ departure: t.departure, customerId: rana.id, status: 'EXPIRED' });
    clock.setNow('2027-06-16T20:59:00Z'); // 23:59 in Beirut (UTC+3 in summer)
    await service.completeFinishedTrips();
    expect(await statusOf(confirmed.id)).toBe('CONFIRMED');
    clock.setNow('2027-06-16T21:05:00Z'); // Jun. 17, 00:05 in Beirut
    const result = await service.completeFinishedTrips();
    expect(result.completed).toBeGreaterThanOrEqual(1);
    expect(await statusOf(confirmed.id)).toBe('COMPLETED');
    expect(await statusOf(cancelled.id)).toBe('CANCELLED');
    expect(await statusOf(expired.id)).toBe('EXPIRED');
    expect((await prisma.departure.findUnique({ where: { id: t.departure.id } })).status).toBe('DEPARTED');
  });
});
