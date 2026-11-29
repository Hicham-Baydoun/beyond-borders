// FR-PAY-01 card checkout and FR-PAY-03 confirmation by a signed webhook.
// Webhooks are signed with Stripe's own test helper and the real secret check runs; only the two calls that
// need Stripe's servers (create a checkout session, refund) are replaced.
const request = require('supertest');
const Stripe = require('stripe');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const env = require('../../../config/env');
const gateway = require('../../../adapters/paymentGateway');
const { Events, on } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m05payment');
const stripe = new Stripe('sk_test_signing_only');

const events = [];
for (const name of [Events.PAYMENT_RECEIVED, Events.BOOKING_CONFIRMED, Events.PAYMENT_LATE, Events.REFUND_COMPLETED, Events.BOOKING_STATUS_CHANGED]) {
  on(name, (p) => events.push({ name, ...p }));
}

// A checkout.session.completed event, signed like Stripe signs it.
function webhook(session, { secret = env.STRIPE_WEBHOOK_SECRET, signature } = {}) {
  const payload = JSON.stringify({ id: `evt_${Date.now()}`, object: 'event', type: 'checkout.session.completed', data: { object: session } });
  const header = signature ?? stripe.webhooks.generateTestHeaderString({ payload, secret });
  return request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('stripe-signature', header).send(payload);
}
const paid = (booking, over = {}) => ({
  id: `cs_test_${booking.reference}`,
  payment_status: 'paid',
  payment_intent: `pi_${booking.reference}_${Math.random().toString(36).slice(2, 8)}`,
  amount_total: Math.round(Number(booking.totalPrice) * 100),
  currency: 'usd',
  metadata: { bookingReference: booking.reference },
  ...over,
});

let trip;
let rana;
beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 30 });
  rana = await f.customer();
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-PAY-01 checkout', () => {
  test('TC-PAY-01-01: "Pay by card" asks Stripe for the full total and sends the customer there', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, travelers: 2, total: 1300 });
    const create = jest.spyOn(gateway, 'createCheckout').mockResolvedValue({ id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
    const asRana = await f.loggedIn(app, rana);
    const res = await asRana.post('/api/v1/payments/checkout').send({ reference: b.reference }).expect(200);
    expect(res.body.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ reference: b.reference, amountCents: 130000, currency: 'usd', customerEmail: rana.email }));
    expect(create.mock.calls[0][0].successUrl).toMatch(new RegExp(`/payment/success\\?ref=${b.reference}$`));
    expect((await prisma.booking.findUnique({ where: { id: b.id } })).checkoutSessionId).toBe('cs_test_123');
  });

  test('only a PENDING booking whose hold is still running can be paid, and only by its owner', async () => {
    const asRana = await f.loggedIn(app, rana);
    const done = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED' });
    expect((await asRana.post('/api/v1/payments/checkout').send({ reference: done.reference })).body.error).toMatch(/already paid/);
    const late = await f.booking({ departure: trip.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 1000) });
    expect((await asRana.post('/api/v1/payments/checkout').send({ reference: late.reference })).body.details.code).toBe('HOLD_ENDED');
    const someoneElse = await f.loggedIn(app, await f.customer());
    const mine = await f.booking({ departure: trip.departure, customerId: rana.id });
    await someoneElse.post('/api/v1/payments/checkout').send({ reference: mine.reference }).expect(404);
  });

  test('without Stripe keys, checkout says card payments are not set up', async () => {
    const saved = env.STRIPE_SECRET_KEY;
    env.STRIPE_SECRET_KEY = undefined;
    try {
      const b = await f.booking({ departure: trip.departure, customerId: rana.id });
      const asRana = await f.loggedIn(app, rana);
      const res = await asRana.post('/api/v1/payments/checkout').send({ reference: b.reference }).expect(503);
      expect(res.body.error).toMatch(/not set up/);
    } finally {
      env.STRIPE_SECRET_KEY = saved;
    }
  });
});

describe('FR-PAY-03 signed webhook', () => {
  test('a paid session confirms the booking with exactly one payment row, even when Stripe sends it twice', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, travelers: 2, total: 1300 });
    const session = paid(b);
    const first = await webhook(session).expect(200);
    expect(first.body.result).toBe('confirmed');
    const again = await webhook(session).expect(200);
    expect(again.body.result).toBe('duplicate');

    const row = await prisma.booking.findUnique({ where: { id: b.id }, include: { payments: true } });
    expect(row.status).toBe('CONFIRMED');
    expect(row.confirmedAt).not.toBeNull();
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({ type: 'PAYMENT', method: 'CARD', gatewayTxnId: session.payment_intent });
    expect(row.payments[0].amount.toFixed(2)).toBe('1300.00');
    expect(events.filter((e) => e.name === Events.PAYMENT_RECEIVED && e.bookingId === b.id)).toHaveLength(1);
    expect(events.some((e) => e.name === Events.BOOKING_CONFIRMED && e.bookingId === b.id)).toBe(true);
  });

  test('TC-PAY-03-04: no signature or a made-up one gives 400 and changes nothing', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id });
    await webhook(paid(b), { signature: '' }).expect(400);
    await webhook(paid(b), { secret: 'whsec_someone_else' }).expect(400);
    expect((await prisma.booking.findUnique({ where: { id: b.id } })).status).toBe('PENDING');
  });

  test('an unpaid session (declined card) leaves the booking PENDING', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id });
    expect((await webhook(paid(b, { payment_status: 'unpaid' }))).body.result).toBe('ignored');
    expect((await prisma.booking.findUnique({ where: { id: b.id } })).status).toBe('PENDING');
  });

  test('paid after the hold ended: the booking expires, the money is refunded and the admin is told', async () => {
    const refund = jest.spyOn(gateway, 'refund').mockResolvedValue({ id: 're_test_1', status: 'succeeded' });
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 60_000) });
    const session = paid(b);
    expect((await webhook(session)).body.result).toBe('late');
    const row = await prisma.booking.findUnique({ where: { id: b.id }, include: { payments: { orderBy: { id: 'asc' } } } });
    expect(row.status).toBe('EXPIRED');
    expect(row.payments.map((p) => [p.type, p.refundStatus])).toEqual([
      ['PAYMENT', null],
      ['REFUND', 'COMPLETED'],
    ]);
    expect(refund).toHaveBeenCalledWith(session.payment_intent, session.amount_total);
    expect(events.some((e) => e.name === Events.PAYMENT_LATE && e.bookingId === b.id && e.reason === 'NOT_PENDING')).toBe(true);
  });

  test('a payment for a REFUNDED booking never changes its status (TC-BKG-10-02)', async () => {
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: 're_test_2', status: 'succeeded' });
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'REFUNDED' });
    expect((await webhook(paid(b))).body.result).toBe('late');
    expect((await prisma.booking.findUnique({ where: { id: b.id } })).status).toBe('REFUNDED');
  });

  test('a wrong amount does not confirm the booking; it is refunded', async () => {
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: 're_test_3', status: 'succeeded' });
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, total: 650 });
    expect((await webhook(paid(b, { amount_total: 100 }))).body.result).toBe('late');
    expect((await prisma.booking.findUnique({ where: { id: b.id } })).status).toBe('PENDING');
    expect(events.some((e) => e.name === Events.PAYMENT_LATE && e.bookingId === b.id && e.reason === 'WRONG_AMOUNT')).toBe(true);
  });

  test('a session for an unknown booking is acknowledged and ignored', async () => {
    const res = await webhook({ ...paid({ reference: 'ZZZZZZ', totalPrice: 1 }), metadata: { bookingReference: 'ZZZZZZ' } }).expect(200);
    expect(res.body.result).toBe('unknown_booking');
  });
});
