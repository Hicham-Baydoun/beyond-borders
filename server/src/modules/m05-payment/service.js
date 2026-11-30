// M5 Payment: business rules.
// FR-PAY-01 card checkout on the gateway's page, FR-PAY-02 full payment only, FR-PAY-03 confirm only on a signed
// webhook, FR-PAY-04 office payments (cash, bank transfer), FR-PAY-06 refunds.
const { Prisma } = require('@prisma/client');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const gateway = require('../../adapters/paymentGateway');
const { Events, emit } = require('../../lib/eventBus');
const { AppError, badRequest, conflict, notFound } = require('../../lib/errors');
const bookings = require('../m04-booking/service');
const repo = require('./repository');

const D = Prisma.Decimal;
const cents = (decimal) => new D(decimal).times(100).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber();
const dollars = (amountCents) => (amountCents / 100).toFixed(2);
const usd = (decimal) => `$${Number(decimal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Office dates arrive as 'YYYY-MM-DD'; noon UTC stays on the same calendar day at the agency.
const officeDate = (iso) => new Date(`${iso}T12:00:00Z`);
const SYSTEM = { kind: 'SYSTEM', name: 'System' };

const NOT_PAYABLE = {
  CONFIRMED: 'This booking is already paid and confirmed.',
  EXPIRED: 'This booking has expired. Create a new booking.',
  CANCELLED: 'This booking was cancelled, so it cannot be paid.',
  REFUNDED: 'This booking was refunded, so it cannot be paid.',
  COMPLETED: 'This trip is completed, so it cannot be paid.',
};

const MSG = {
  holdEnded: 'This booking has expired. Create a new booking.',
  futureDate: "The date can't be in the future. Enter the day the money changed hands.",
  refundNotFound: 'We could not find this refund. Refresh the list and try again.',
  refundDone: 'This refund is already completed.',
  cardRefund: 'Card refunds are completed by the payment provider. Nothing to record here.',
};

const paymentDto = (p) => ({
  id: p.id,
  bookingId: p.bookingId,
  type: p.type,
  method: p.method,
  amount: p.amount.toFixed(2),
  currency: p.currency,
  paidOn: p.paidOn,
  receiptNo: p.receiptNo,
  transactionId: p.gatewayTxnId,
  reason: p.reason,
  refundStatus: p.refundStatus,
  recordedBy: p.recordedByStaff?.fullName ?? null,
});

// ---------- For M4 (booking pages, cancellation) ----------

// Completed payments minus completed refunds, as a 2-decimal string. `db`: the caller's transaction.
async function amountPaid(bookingId, db) {
  const { paid, refunded } = await repo.totals(bookingId, db);
  return new D(paid).minus(refunded).toFixed(2);
}

const paymentsForBooking = async (bookingId) => (await repo.listForBooking(bookingId)).map(paymentDto);

// FR-PAY-02: the full amount or nothing. Deposits and partial payments are refused.
function assertFullAmount(booking, amount) {
  if (cents(amount) === cents(booking.totalPrice)) return;
  const message = `The amount must be the full total of ${usd(booking.totalPrice)}. Deposits are not accepted.`;
  throw badRequest(message, { amount: [message] });
}

function notInFuture(field, iso) {
  if (iso > agencyToday()) throw badRequest(MSG.futureDate, { [field]: [MSG.futureDate] });
}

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

// ---------- FR-PAY-04: cash and bank-transfer payments recorded by an agent ----------

async function recordOfficePayment(staff, { reference, amount, method, paidOn, receiptNo }) {
  notInFuture('paidOn', paidOn);
  const outcome = await bookings.withLockedBooking(reference, async (tx, booking) => {
    if (!booking) throw notFound(bookings.MSG.bookingNotFound);
    if (booking.status !== 'PENDING') throw conflict(NOT_PAYABLE[booking.status] ?? 'This booking cannot be paid.');
    // Checked even if the expiry job has not run yet (FR-BKG-08).
    if (booking.holdUntil <= clock.now()) throw conflict(MSG.holdEnded, { code: 'HOLD_ENDED' });
    assertFullAmount(booking, amount);
    const payment = await repo.create(
      { bookingId: booking.id, type: 'PAYMENT', method, amount: new D(amount).toFixed(2), currency: booking.currency, receiptNo, recordedByStaffId: staff.id, paidOn: officeDate(paidOn) },
      tx,
    );
    const change = await bookings.changeStatus(tx, booking, 'CONFIRMED');
    return { booking, payment, change };
  });
  bookings.announce(outcome.change, staff);
  emit(Events.PAYMENT_RECEIVED, { actor: staff, bookingId: outcome.booking.id, reference: outcome.booking.reference, paymentId: outcome.payment.id, method });
  return { payment: paymentDto(outcome.payment), status: 'CONFIRMED' };
}

// ---------- FR-PAY-03: the signed webhook ----------

// Returns what happened, for the log and the tests: 'ignored', 'unknown_booking', 'duplicate', 'confirmed', 'late',
// 'refund_completed' or 'refund_failed'.
async function handleWebhook(rawBody, signature) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new AppError(503, 'Card payments are not set up.');
  let event;
  try {
    event = gateway.verifyWebhook(rawBody, signature); // the signature is the authentication
  } catch {
    throw badRequest('Invalid webhook signature.');
  }
  if (event.type === 'refund.updated' || event.type === 'charge.refund.updated') return handleRefundUpdate(event.data.object);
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

// ---------- FR-PAY-06: refunds ----------
// A refund goes back the way the money came in (BR-05). It starts PENDING and becomes COMPLETED only when the
// gateway confirms it (card) or an agent records paying it (cash, bank transfer). When the last pending refund of a
// cancelled booking completes, the booking becomes REFUNDED.

// Called by M4 after a cancellation commits. amount: 2-decimal string above 0. Returns the refund, or null when
// nothing was ever paid.
async function startRefund({ booking, amount, reason, actor }) {
  const original = await repo.latestPayment(booking.id);
  if (!original) return null;
  let refund = await repo.create({
    bookingId: booking.id,
    type: 'REFUND',
    method: original.method,
    amount,
    currency: original.currency,
    reason,
    refundStatus: 'PENDING',
    recordedByStaffId: actor?.kind === 'STAFF' ? actor.id : null,
    paidOn: clock.now(),
  });
  emit(Events.REFUND_STARTED, { actor, bookingId: booking.id, reference: booking.reference, paymentId: refund.id, method: refund.method, amount });
  if (original.method !== 'CARD') return paymentDto(refund);

  try {
    const r = await gateway.refund(original.gatewayTxnId, cents(amount));
    refund = await repo.update(refund.id, { gatewayTxnId: r.id });
    if (r.status === 'succeeded') await completeRefund(refund, {}, SYSTEM);
    else if (r.status === 'failed' || r.status === 'canceled') refundFailed(refund, booking.reference);
  } catch (err) {
    console.error(`Card refund failed for booking ${booking.reference}:`, err.message);
    refundFailed(refund, booking.reference);
  }
  return paymentDto(await repo.findById(refund.id));
}

const refundFailed = (refund, reference) => emit(Events.REFUND_FAILED, { bookingId: refund.bookingId, reference, paymentId: refund.id });

// Marks a pending refund COMPLETED and, if it was the last one, the cancelled booking REFUNDED; one transaction.
// Returns false when it was already completed (a repeated webhook, or two agents at once).
async function completeRefund(refund, data, actor) {
  const outcome = await bookings.withLockedBookingById(refund.bookingId, async (tx, booking) => {
    if (!(await repo.completePendingRefund(refund.id, data, tx))) return { done: false };
    const stillPending = await repo.countPendingRefunds(booking.id, tx);
    const changes = booking.status === 'CANCELLED' && stillPending === 0 ? [await bookings.changeStatus(tx, booking, 'REFUNDED')] : [];
    return { done: true, booking, changes };
  });
  if (!outcome.done) return false;
  for (const change of outcome.changes) bookings.announce(change, actor);
  emit(Events.REFUND_COMPLETED, { actor, bookingId: refund.bookingId, reference: outcome.booking.reference, paymentId: refund.id });
  return true;
}

// Stripe tells us how a card refund ended.
async function handleRefundUpdate(stripeRefund) {
  const row = await repo.findByGatewayTxn(stripeRefund.id);
  if (!row || row.type !== 'REFUND') return 'ignored';
  if (stripeRefund.status === 'succeeded') return (await completeRefund(row, {}, SYSTEM)) ? 'refund_completed' : 'duplicate';
  if (stripeRefund.status === 'failed' || stripeRefund.status === 'canceled') {
    refundFailed(row, stripeRefund.metadata?.bookingReference ?? null);
    return 'refund_failed';
  }
  return 'ignored';
}

// An agent records paying a cash or bank-transfer refund. The amount can't be changed.
async function completeOfficeRefund(id, { paidOn, receiptNo, amount }, staff) {
  const refund = await repo.findById(id);
  if (!refund || refund.type !== 'REFUND') throw notFound(MSG.refundNotFound);
  if (refund.refundStatus === 'COMPLETED') throw conflict(MSG.refundDone);
  if (refund.method === 'CARD') throw conflict(MSG.cardRefund);
  if (amount !== undefined && cents(amount) !== cents(refund.amount)) {
    const message = `The refund must be ${usd(refund.amount)}, as calculated by the cancellation policy.`;
    throw badRequest(message, { amount: [message] });
  }
  notInFuture('paidOn', paidOn);
  const done = await completeRefund(refund, { receiptNo, paidOn: officeDate(paidOn), recordedByStaffId: staff.id }, staff);
  if (!done) throw conflict(MSG.refundDone);
  return paymentDto(await repo.findById(id));
}

// The agents' to-do list: refunds with their booking reference, customer and trip.
async function listRefunds({ status } = {}) {
  const rows = await repo.listRefunds({ status });
  const summaries = await bookings.summariesByIds([...new Set(rows.map((r) => r.bookingId))]);
  return rows.map((r) => ({ ...paymentDto(r), booking: summaries.get(r.bookingId) ?? null }));
}

module.exports = {
  startCheckout,
  handleWebhook,
  recordOfficePayment,
  startRefund,
  completeOfficeRefund,
  listRefunds,
  amountPaid,
  paymentsForBooking,
  assertFullAmount,
  MSG,
};
