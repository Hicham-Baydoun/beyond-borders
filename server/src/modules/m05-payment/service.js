// M5 Payment: business rules. FR-PAY-01 card checkout on the gateway's page, FR-PAY-02 full payment only,
// FR-PAY-03 confirm only on a signed webhook.
const env = require('../../config/env');
const clock = require('../../lib/clock');
const gateway = require('../../adapters/paymentGateway');
const { Events, emit } = require('../../lib/eventBus');
const { AppError, badRequest, conflict } = require('../../lib/errors');
const bookings = require('../m04-booking/service');
const repo = require('./repository');

const cents = (decimal) => Math.round(Number(decimal) * 100);
const dollars = (amountCents) => (amountCents / 100).toFixed(2);

const NOT_PAYABLE = {
  CONFIRMED: 'This booking is already paid and confirmed.',
  EXPIRED: 'This booking has expired. Create a new booking.',
  CANCELLED: 'This booking was cancelled, so it cannot be paid.',
  REFUNDED: 'This booking was refunded, so it cannot be paid.',
  COMPLETED: 'This trip is completed, so it cannot be paid.',
};

// ---------- FR-PAY-01: send the customer to Stripe Checkout ----------

async function startCheckout(customer, reference) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  if (b.status !== 'PENDING') throw conflict(NOT_PAYABLE[b.status] ?? 'This booking cannot be paid.');
  if (b.holdUntil <= clock.now()) throw conflict('The time to pay for this booking has ended. Create a new booking.', { code: 'HOLD_ENDED' });
  if (!gateway.isConfigured()) {
    throw new AppError(503, 'Card payments are not set up yet. Contact the agency to pay by cash or bank transfer.', { code: 'GATEWAY_OFF' });
  }
  const back = (page) => `${env.CLIENT_URL}/payment/${page}?ref=${b.reference}`;
  const session = await gateway.createCheckout({
    reference: b.reference,
    amountCents: cents(b.totalPrice), // FR-PAY-02: the full total, never a deposit
    currency: b.currency.toLowerCase(),
    successUrl: back('success'),
    cancelUrl: back('cancelled'),
    customerEmail: customer.email,
  });
  await bookings.setCheckoutSession(b.id, session.id);
  return { url: session.url };
}

// ---------- FR-PAY-03: the signed webhook ----------

// Returns what happened, for the log and the tests: 'ignored', 'unknown_booking', 'duplicate', 'confirmed' or 'late'.
async function handleWebhook(rawBody, signature) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new AppError(503, 'Card payments are not set up.');
  let event;
  try {
    event = gateway.verifyWebhook(rawBody, signature); // the signature is the authentication
  } catch {
    throw badRequest('Invalid webhook signature.');
  }
  if (event.type !== 'checkout.session.completed') return 'ignored';
  const session = event.data.object;
  if (session.payment_status !== 'paid') return 'ignored'; // declined or unpaid: the booking stays PENDING
  return recordCardPayment({
    reference: session.metadata?.bookingReference,
    paymentIntentId: session.payment_intent,
    amountCents: session.amount_total,
    currency: session.currency,
  });
}

async function recordCardPayment({ reference, paymentIntentId, amountCents, currency }) {
  const outcome = await bookings.withLockedBooking(reference ?? '', async (tx, booking) => {
    if (!booking) return { result: 'unknown_booking' };
    // Stripe retries webhooks: the same payment intent is recorded once.
    if (await repo.findByGatewayTxn(paymentIntentId, tx)) return { result: 'duplicate' };

    const payment = await repo.create(
      { bookingId: booking.id, type: 'PAYMENT', method: 'CARD', amount: dollars(amountCents), currency: currency.toUpperCase(), gatewayTxnId: paymentIntentId, paidOn: clock.now() },
      tx,
    );
    const fullAmount = amountCents === cents(booking.totalPrice) && currency.toUpperCase() === booking.currency; // FR-PAY-02
    const inTime = booking.status === 'PENDING' && booking.holdUntil > clock.now();
    if (fullAmount && inTime) {
      const change = await bookings.changeStatus(tx, booking, 'CONFIRMED');
      return { result: 'confirmed', booking, payment, changes: [change] };
    }
    // Paid too late (hold ended, or no longer PENDING) or the wrong amount: keep the money's record, refund it.
    const changes = booking.status === 'PENDING' && !inTime ? [await bookings.changeStatus(tx, booking, 'EXPIRED')] : [];
    return { result: 'late', booking, payment, changes, reason: fullAmount ? 'NOT_PENDING' : 'WRONG_AMOUNT' };
  });

  // After the commit: announcements and the refund call (never inside the transaction; keep the webhook fast).
  for (const change of outcome.changes ?? []) bookings.announce(change);
  if (outcome.result === 'confirmed') {
    emit(Events.PAYMENT_RECEIVED, { bookingId: outcome.booking.id, reference, paymentId: outcome.payment.id, method: 'CARD' });
  }
  if (outcome.result === 'late') await refundLatePayment(outcome, amountCents, currency);
  return outcome.result;
}

// A payment that can't confirm its booking is refunded in full, and the admin is told (PAYMENT_LATE).
async function refundLatePayment({ booking, payment, reason }, amountCents, currency) {
  emit(Events.PAYMENT_LATE, { bookingId: booking.id, reference: booking.reference, paymentId: payment.id, reason });
  try {
    const r = await gateway.refund(payment.gatewayTxnId, amountCents);
    const refund = await repo.create({
      bookingId: booking.id,
      type: 'REFUND',
      method: 'CARD',
      amount: dollars(amountCents),
      currency: currency.toUpperCase(),
      gatewayTxnId: r.id,
      refundStatus: r.status === 'succeeded' ? 'COMPLETED' : 'PENDING',
      reason: reason === 'WRONG_AMOUNT' ? 'Automatic refund: amount did not match the booking total' : 'Automatic refund: paid after the booking stopped waiting for payment',
      paidOn: clock.now(),
    });
    if (refund.refundStatus === 'COMPLETED') emit(Events.REFUND_COMPLETED, { bookingId: booking.id, paymentId: refund.id, automatic: true });
  } catch (err) {
    console.error(`Automatic refund failed for booking ${booking.reference}:`, err.message);
    emit(Events.REFUND_FAILED, { bookingId: booking.id, reference: booking.reference, paymentId: payment.id });
  }
}

module.exports = { startCheckout, handleWebhook };
