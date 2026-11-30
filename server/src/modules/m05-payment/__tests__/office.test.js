// FR-PAY-02 full payment only, FR-PAY-04 office payments, FR-PAY-06 refunds (agent completion and the card
// refund webhook). Webhooks are signed with Stripe's test helper; the real signature check runs.
const request = require('supertest');
const Stripe = require('stripe');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const env = require('../../../config/env');
const clock = require('../../../lib/clock');
const { Events, on } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m05office');
const stripe = new Stripe('sk_test_signing_only');

const events = [];
for (const name of [Events.PAYMENT_RECEIVED, Events.BOOKING_CONFIRMED, Events.REFUND_COMPLETED, Events.REFUND_FAILED]) on(name, (p) => events.push({ name, ...p }));

const statusOf = async (id) => (await prisma.booking.findUnique({ where: { id } })).status;
const HOLD = new Date('2027-03-02T09:00:00Z'); // agent hold from Mar. 1, 09:00

function signed(type, object) {
  const payload = JSON.stringify({ id: `evt_${Date.now()}`, object: 'event', type, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
  return request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('stripe-signature', header).send(payload);
}

// A cancelled booking with its payment and a pending refund, as M4's cancellation leaves it.
async function cancelledWithRefund({ method, refund, total = 890 }) {
  const b = await f.booking({ departure: trip.departure, customerId: karim.id, status: 'CANCELLED', total, holdUntil: HOLD });
  await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method, amount: total, receiptNo: 'R-1', gatewayTxnId: method === 'CARD' ? `pi_${b.reference}` : null } });
  const row = await prisma.payment.create({
    data: { bookingId: b.id, type: 'REFUND', method, amount: refund, refundStatus: 'PENDING', reason: 'Change of plans', gatewayTxnId: method === 'CARD' ? `re_${b.reference}` : null },
  });
  return { booking: b, refund: row };
}

let trip;
let karim;
let nour;
let asNour;
const office = (body) => asNour.post('/api/v1/payments/office').send({ method: 'CASH', paidOn: '2027-03-01', receiptNo: 'R-2027-0154', ...body });

beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 890, departures: [['2027-07-03', '2027-07-08']] });
  karim = await f.customer({ fullName: 'Karim Haddad' });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh' });
});
beforeEach(async () => {
  clock.setNow('2027-03-01T10:00:00Z');
  asNour = await f.loggedIn(app, nour);
});
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-PAY-04 office payments', () => {
  test('TC-PAY-04-01: $890 cash with receipt R-2027-0154 confirms the booking; the payment shows Nour', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: karim.id, total: 890, holdUntil: HOLD, channel: 'AGENT', createdByStaffId: nour.id });
    const res = await office({ reference: b.reference, amount: '890.00' }).expect(201);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', payment: { method: 'CASH', amount: '890.00', receiptNo: 'R-2027-0154', recordedBy: 'Nour Saleh' } });
    expect(await statusOf(b.id)).toBe('CONFIRMED');
    expect(events.find((e) => e.name === Events.PAYMENT_RECEIVED && e.reference === b.reference)).toMatchObject({ method: 'CASH', actor: { id: nour.id } });
    expect(events.find((e) => e.name === Events.BOOKING_CONFIRMED && e.reference === b.reference)).toBeTruthy();
  });

  test('TC-PAY-04-02: a bank transfer without its number is refused; with BLOM-TRX-88421907 it confirms', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: karim.id, total: 1450, travelers: 2, holdUntil: HOLD });
    const missing = await office({ reference: b.reference, amount: 1450, method: 'BANK_TRANSFER', receiptNo: '' }).expect(400);
    expect(missing.body.details.receiptNo).toEqual(['Transfer number is required.']);
    await office({ reference: b.reference, amount: 1450, method: 'BANK_TRANSFER', receiptNo: 'BLOM-TRX-88421907' }).expect(201);
    expect(await statusOf(b.id)).toBe('CONFIRMED');
  });

  test('TC-PAY-04-03: a customer calling the office route gets 403 and the booking stays PENDING', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: karim.id, total: 890, holdUntil: HOLD });
    const asKarim = await f.loggedIn(app, karim);
    await asKarim.post('/api/v1/payments/office').send({ reference: b.reference, amount: 890, method: 'CASH', paidOn: '2027-03-01', receiptNo: 'X1' }).expect(403);
    expect(await statusOf(b.id)).toBe('PENDING');
  });

  test('an expired hold, a paid booking or a future date is refused, and nothing is recorded', async () => {
    const ended = await f.booking({ departure: trip.departure, customerId: karim.id, total: 890, holdUntil: new Date('2027-03-01T09:00:00Z') });
    expect((await office({ reference: ended.reference, amount: 890 }).expect(409)).body.error).toBe('This booking has expired. Create a new booking.');
    const paid = await f.booking({ departure: trip.departure, customerId: karim.id, status: 'CONFIRMED', total: 890, holdUntil: HOLD });
    expect((await office({ reference: paid.reference, amount: 890 }).expect(409)).body.error).toBe('This booking is already paid and confirmed.');
    const b = await f.booking({ departure: trip.departure, customerId: karim.id, total: 890, holdUntil: HOLD });
    expect((await office({ reference: b.reference, amount: 890, paidOn: '2027-03-02' }).expect(400)).body.details.paidOn).toBeTruthy();
    expect(await prisma.payment.count({ where: { bookingId: { in: [ended.id, paid.id, b.id] } } })).toBe(0);
  });
});

describe('FR-PAY-02 full payment only', () => {
  test('TC-PAY-02-02: $300 cash on an $890 booking is a deposit: refused, booking PENDING, no payment row', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: karim.id, total: 890, holdUntil: HOLD });
    const res = await office({ reference: b.reference, amount: '300' }).expect(400);
    expect(res.body.error).toBe('The amount must be the full total of $890.00. Deposits are not accepted.');
    expect(await statusOf(b.id)).toBe('PENDING');
    expect(await prisma.payment.count({ where: { bookingId: b.id } })).toBe(0);
  });
});

describe('FR-PAY-06 refunds', () => {
  test('TC-PAY-06-02: Nour completes a $725 cash refund with RF-2027-0032; the booking becomes REFUNDED', async () => {
    const { booking, refund } = await cancelledWithRefund({ method: 'CASH', refund: 725, total: 1450 });
    const list = await asNour.get('/api/v1/payments/refunds?status=PENDING').expect(200);
    expect(list.body.refunds.find((r) => r.id === refund.id)).toMatchObject({ amount: '725.00', method: 'CASH', booking: { reference: booking.reference, customerName: 'Karim Haddad' } });

    const res = await asNour.post(`/api/v1/payments/refunds/${refund.id}/complete`).send({ paidOn: '2027-03-01', receiptNo: 'RF-2027-0032' }).expect(200);
    expect(res.body.refund).toMatchObject({ refundStatus: 'COMPLETED', receiptNo: 'RF-2027-0032', recordedBy: 'Nour Saleh' });
    expect(await statusOf(booking.id)).toBe('REFUNDED');
    expect(events.find((e) => e.name === Events.REFUND_COMPLETED && e.paymentId === refund.id)).toBeTruthy();
    await asNour.post(`/api/v1/payments/refunds/${refund.id}/complete`).send({ paidOn: '2027-03-01', receiptNo: 'RF-2027-0032' }).expect(409);
  });

  test('TC-PAY-06-04: $800 instead of $725 is refused; an empty receipt is refused; a card refund cannot be completed by hand', async () => {
    const { booking, refund } = await cancelledWithRefund({ method: 'CASH', refund: 725, total: 1450 });
    const wrong = await asNour.post(`/api/v1/payments/refunds/${refund.id}/complete`).send({ paidOn: '2027-03-01', receiptNo: 'RF-1', amount: '800' }).expect(400);
    expect(wrong.body.error).toBe('The refund must be $725.00, as calculated by the cancellation policy.');
    const empty = await asNour.post(`/api/v1/payments/refunds/${refund.id}/complete`).send({ paidOn: '2027-03-01', receiptNo: '' }).expect(400);
    expect(empty.body.details.receiptNo).toEqual(['Receipt number is required.']);
    expect(await statusOf(booking.id)).toBe('CANCELLED');

    const card = await cancelledWithRefund({ method: 'CARD', refund: 801 });
    await asNour.post(`/api/v1/payments/refunds/${card.refund.id}/complete`).send({ paidOn: '2027-03-01', receiptNo: 'RF-2' }).expect(409);
  });

  test('TC-PAY-06-01: the signed refund webhook completes a card refund and the booking becomes REFUNDED; a repeat changes nothing', async () => {
    const { booking, refund } = await cancelledWithRefund({ method: 'CARD', refund: 801 });
    const res = await signed('refund.updated', { id: `re_${booking.reference}`, object: 'refund', status: 'succeeded', amount: 80100 }).expect(200);
    expect(res.body.result).toBe('refund_completed');
    expect((await prisma.payment.findUnique({ where: { id: refund.id } })).refundStatus).toBe('COMPLETED');
    expect(await statusOf(booking.id)).toBe('REFUNDED');
    expect((await signed('refund.updated', { id: `re_${booking.reference}`, object: 'refund', status: 'succeeded' })).body.result).toBe('duplicate');
  });

  test('TC-PAY-06-03: a failed card refund stays PENDING, the booking stays CANCELLED, and the admin is alerted', async () => {
    const { booking, refund } = await cancelledWithRefund({ method: 'CARD', refund: 801 });
    const res = await signed('refund.updated', { id: `re_${booking.reference}`, object: 'refund', status: 'failed' }).expect(200);
    expect(res.body.result).toBe('refund_failed');
    expect((await prisma.payment.findUnique({ where: { id: refund.id } })).refundStatus).toBe('PENDING');
    expect(await statusOf(booking.id)).toBe('CANCELLED');
    expect(events.find((e) => e.name === Events.REFUND_FAILED && e.paymentId === refund.id)).toBeTruthy();
  });

  test('customers cannot see or complete refunds', async () => {
    const asKarim = await f.loggedIn(app, karim);
    await asKarim.get('/api/v1/payments/refunds').expect(403);
    await asKarim.post('/api/v1/payments/refunds/1/complete').send({ paidOn: '2027-03-01', receiptNo: 'X' }).expect(403);
  });
});
