// M4 Booking: business rules. Other modules call these functions, never the repository.
// FR-BKG-01 online booking, FR-BKG-02 passport check, FR-BKG-03 no overbooking, FR-BKG-04 reference,
// FR-BKG-05 My Bookings and traveler changes, FR-BKG-06 cancel with the refund amount, FR-BKG-07 agent bookings,
// FR-BKG-08 expire holds, FR-BKG-09 complete trips, FR-BKG-10 status changes,
// FR-SRC-04 places left (one source of truth, used by M2, M3 and here).
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const { protectPassport, toTravelerDto } = require('../../lib/passport');
const { isStaffRole } = require('@bb/shared');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const accounts = require('../m01-accounts/service');
const { totalFor, day } = require('../m02-catalog/pricing');
const { assertTransition } = require('./stateMachine');
const { generateReference } = require('./reference');
const { calculateRefund, daysBetween } = require('./refund');
const repo = require('./repository');

// These modules also call this one, so they are loaded on first use (no require cycle).
const catalog = () => require('../m02-catalog/service');
const payments = () => require('../m05-payment/service');
const policy = () => require('../m11-admin/service');

const HOLD_MINUTES = 15; // BR-02, online bookings
const AGENT_HOLD_HOURS = 24; // BR-02, agent bookings
const CHANGE_DAYS = 7; // BR-04, traveler changes until 7 days before departure
const REFERENCE_TRIES = 5;
const SYSTEM = { kind: 'SYSTEM', name: 'System' };

const MSG = {
  departureNotFound: 'We could not find this departure. Go back to the trip and choose a date again.',
  notBookable: 'This departure can no longer be booked. Choose another date.',
  bookingNotFound: 'We could not find this booking. Check the reference and try again.',
  changedMeanwhile: 'This booking was changed by someone else a moment ago. Refresh the page and try again.',
  customerClosed: 'This customer account is deactivated, so it cannot get new bookings.',
  changeWindow: `Traveler details can be changed until ${CHANGE_DAYS} days before departure.`,
  callAgency: ' Please call the agency.',
  sameCount: 'The number of travelers cannot be changed. Cancel and book again.',
  notTheseTravelers: 'These travelers do not belong to this booking. Refresh the page and try again.',
  started: 'This trip has already started, so the booking can no longer be cancelled.',
};

const fieldError = (field, message) => badRequest(message, { [field]: [message] });
const usDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const actorOf = (user) => (user.kind === 'CUSTOMER' ? { kind: 'CUSTOMER', id: user.id, name: user.name } : { kind: 'STAFF', id: user.id, name: user.name, role: user.role });
const daysBefore = (departure, today = agencyToday()) => daysBetween(today, day(departure.departureDate));

// ---------- Places left (FR-SRC-04) ----------

// Map(departureId -> places left), counted now. `db` lets the booking lock use its own transaction.
const placesLeft = (departureIds, db) => repo.placesLeft(departureIds, clock.now(), db);

// ---------- FR-BKG-02 and the checks the shared schema can't do ----------

// Used by online and agent bookings and by traveler changes. An expiry exactly on the return date is accepted
// (TC-BKG-02-02).
function validateTravelers(departure, travelers, today = agencyToday()) {
  travelers.forEach((t, i) => {
    if (t.dateOfBirth > today) throw fieldError(`travelers.${i}.dateOfBirth`, `The date of birth of ${t.fullName} can't be in the future.`);
    if (t.passportExpiry < departure.returnDate) {
      throw fieldError(
        `travelers.${i}.passportExpiry`,
        `The passport of ${t.fullName} expires before the return date (${usDate(departure.returnDate)}).`,
      );
    }
  });
}

const travelerRow = (t) => ({
  fullName: t.fullName,
  dateOfBirth: new Date(`${t.dateOfBirth}T00:00:00Z`),
  passportExpiry: new Date(`${t.passportExpiry}T00:00:00Z`),
  ...protectPassport(t.passportNo), // encrypted; only the last 3 characters in clear (NFR-SEC-03)
});

// ---------- FR-BKG-10 status changes ----------

// Changes the status inside the caller's transaction. Emit the events only after the commit (announce()).
async function changeStatus(tx, booking, to, extra = {}) {
  assertTransition(booking.status, to);
  const now = clock.now();
  const stamps = { ...(to === 'CONFIRMED' && { confirmedAt: now }), ...(to === 'CANCELLED' && { cancelledAt: now }) };
  const ok = await repo.changeStatus(tx, booking.id, booking.status, to, { ...stamps, ...extra });
  if (!ok) throw conflict(MSG.changedMeanwhile);
  return { bookingId: booking.id, reference: booking.reference, from: booking.status, to };
}

const STATUS_EVENTS = {
  CONFIRMED: Events.BOOKING_CONFIRMED,
  CANCELLED: Events.BOOKING_CANCELLED,
  EXPIRED: Events.BOOKING_EXPIRED,
  COMPLETED: Events.BOOKING_COMPLETED,
};

// One audit entry per change (BOOKING_STATUS_CHANGED), plus the specific event other modules listen to.
function announce(change, actor = null) {
  emit(Events.BOOKING_STATUS_CHANGED, { ...change, actor });
  if (STATUS_EVENTS[change.to]) emit(STATUS_EVENTS[change.to], { ...change, actor });
}

// ---------- FR-BKG-01, 03, 04, 07: create a booking ----------

function bookableOrFail(departure, today) {
  if (!departure) throw notFound(MSG.departureNotFound);
  const pkg = departure.package;
  if (departure.status !== 'OPEN' || departure.departureDate <= today || pkg.status !== 'ACTIVE' || pkg.destination.status !== 'ACTIVE') {
    throw conflict(MSG.notBookable);
  }
}

// Online and agent bookings share every check; only the hold and "created by" differ (BR-02).
async function placeBooking({ customerId, departureId, travelers, channel, staff = null }) {
  const today = agencyToday();
  const before = await catalog().getDeparture(departureId);
  bookableOrFail(before, today);
  validateTravelers(before, travelers, today);

  const price = await catalog().priceFor(departureId, today); // BR-01, frozen on the booking below
  const holdMs = channel === 'AGENT' ? AGENT_HOLD_HOURS * 3_600_000 : HOLD_MINUTES * 60_000;

  for (let attempt = 1; ; attempt += 1) {
    try {
      const booking = await prisma.$transaction(async (tx) => {
        // FR-BKG-03: lock the departure, re-check it, count places with the same transaction, then insert.
        if (!(await repo.lockDeparture(tx, departureId))) throw notFound(MSG.departureNotFound);
        bookableOrFail(await catalog().getDeparture(departureId, tx), today);
        const left = (await placesLeft([departureId], tx)).get(departureId) ?? 0;
        if (left < travelers.length) {
          throw conflict(
            left === 0 ? 'This departure is full. Choose another date.' : `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this departure.`,
            { code: 'NOT_ENOUGH_PLACES', placesLeft: left },
          );
        }
        return repo.createBooking(
          tx,
          {
            reference: generateReference(),
            customerId,
            departureId,
            channel,
            createdByStaffId: staff?.id ?? null,
            status: 'PENDING',
            pricePerPerson: price.pricePerPerson,
            totalPrice: totalFor(price.pricePerPerson, travelers.length),
            holdUntil: new Date(clock.now().getTime() + holdMs),
          },
          travelers.map(travelerRow),
        );
      });
      emit(Events.BOOKING_CREATED, { actor: staff, bookingId: booking.id, reference: booking.reference, customerId, channel });
      return summaryDto(booking);
    } catch (err) {
      // FR-BKG-04: a reference clash (extremely rare) rolls the transaction back; try again with a new code.
      const clash = err?.code === 'P2002' && String(err.meta?.target ?? '').includes('reference');
      if (!clash || attempt >= REFERENCE_TRIES) throw err;
    }
  }
}

// customer: the logged-in user ({ id, name }). input: validated by bookingCreateSchema.
const createOnlineBooking = (customer, { departureId, travelers }) => placeBooking({ customerId: customer.id, departureId, travelers, channel: 'ONLINE' });

// FR-BKG-07: an agent books for a customer they chose; hold 24 hours, "Created by" is the agent.
async function createAgentBooking(staff, { customerId, departureId, travelers }) {
  const customer = await accounts.getCustomer(customerId);
  if (customer.status === 'DEACTIVATED') throw conflict(MSG.customerClosed);
  return placeBooking({ customerId, departureId, travelers, channel: 'AGENT', staff });
}

const summaryDto = (b) => ({
  reference: b.reference,
  status: b.status,
  pricePerPerson: b.pricePerPerson.toFixed(2),
  totalPrice: b.totalPrice.toFixed(2),
  currency: b.currency,
  travelers: b.travelers.length,
  holdUntil: b.holdUntil,
});

// ---------- Reading bookings ----------

// Customers reach only their own bookings (anything else looks like it does not exist, TC-ACC-04-03);
// staff reach any booking (branch limits arrive with KAN-95).
async function findAccessible(reference, user) {
  const b = await repo.findByReference(reference);
  const own = b && user.kind === 'CUSTOMER' && b.customerId === user.id;
  if (!b || !(own || isStaffRole(user.role))) throw notFound(MSG.bookingNotFound);
  return b;
}

const holdActive = (b) => b.status === 'PENDING' && b.holdUntil > clock.now();

// What the person may do now; the server checks the same rules again when they try.
function allowedActions(b, departure) {
  const days = daysBefore(departure);
  const open = b.status === 'CONFIRMED' || holdActive(b);
  return {
    canEditTravelers: open && days >= CHANGE_DAYS,
    canCancel: (b.status === 'CONFIRMED' || b.status === 'PENDING') && days >= 1,
    daysBefore: days,
  };
}

const departureDto = (d) => ({
  id: d.id,
  departureDate: d.departureDate,
  returnDate: d.returnDate,
  package: { id: d.package.id, title: d.package.title, destination: d.package.destination },
});

// GET /bookings/:ref. Passports go through toTravelerDto(): full for staff, last 3 characters for customers.
async function getBooking(reference, user) {
  const b = await findAccessible(reference, user);
  const departure = await catalog().getDeparture(b.departureId);
  const holdMs = b.status === 'PENDING' ? b.holdUntil.getTime() - clock.now().getTime() : 0;
  const staffView = isStaffRole(user.role);
  return {
    ...summaryDto(b),
    holdActive: holdMs > 0,
    // The countdown starts from the server's clock, so it stays right when testers move the staging clock.
    holdSecondsLeft: Math.max(0, Math.floor(holdMs / 1000)),
    channel: b.channel,
    createdAt: b.createdAt,
    confirmedAt: b.confirmedAt,
    cancelledAt: b.cancelledAt,
    cancelReason: b.cancelReason,
    createdBy: b.createdByStaff?.fullName ?? null,
    ...allowedActions(b, departure),
    amountPaid: await payments().amountPaid(b.id),
    departure: departureDto(departure),
    travelers: b.travelers.map((t) => toTravelerDto({ ...t, dateOfBirth: day(t.dateOfBirth), passportExpiry: day(t.passportExpiry) }, user.role)),
    payments: await payments().paymentsForBooking(b.id),
    ...(staffView && { customer: await accounts.getCustomer(b.customerId) }),
  };
}

// One row of a booking list. customers: Map from accounts.customersByIds (staff lists only).
const listItem = (b, departures, customers) => {
  const d = departures.get(b.departureId);
  const c = customers?.get(b.customerId);
  return {
    reference: b.reference,
    status: b.status,
    channel: b.channel,
    totalPrice: b.totalPrice.toFixed(2),
    currency: b.currency,
    travelers: b._count.travelers,
    createdAt: b.createdAt,
    holdUntil: b.holdUntil,
    createdBy: b.createdByStaff?.fullName ?? null,
    departure: d ? departureDto(d) : null,
    ...(customers && { customer: c ? { id: c.id, fullName: c.fullName, email: c.email, phone: c.phone } : null }),
  };
};

// FR-BKG-05: a customer's own bookings, every status, newest first (FR-CUS-03 history).
async function listMine(customer) {
  const rows = await repo.listByCustomer(customer.id);
  const departures = await catalog().getDepartures([...new Set(rows.map((b) => b.departureId))]);
  return rows.map((b) => listItem(b, departures));
}

// Staff list. q: a booking reference, or a customer's name, email or phone (FR-CUS-02 rules).
async function listForStaff({ q, status, customerId } = {}) {
  const term = (q ?? '').trim();
  const filter = { status, customerId };
  if (term) {
    filter.customerIds = (await accounts.searchCustomers(term)).map((c) => c.id);
    if (/^[A-Za-z0-9]{6}$/.test(term)) filter.reference = term.toUpperCase();
  }
  const rows = await repo.listForStaff(filter);
  const [departures, customers] = await Promise.all([
    catalog().getDepartures([...new Set(rows.map((b) => b.departureId))]),
    accounts.customersByIds([...new Set(rows.map((b) => b.customerId))]),
  ]);
  return rows.map((b) => listItem(b, departures, customers));
}

const countByCustomer = (customerIds) => repo.countByCustomer(customerIds);

// Map(bookingId -> { reference, status, customerName, tripTitle, departureDate }) for M5's refund list.
async function summariesByIds(ids) {
  if (!ids.length) return new Map();
  const rows = await repo.findManyByIds(ids);
  const [departures, customers] = await Promise.all([
    catalog().getDepartures([...new Set(rows.map((b) => b.departureId))]),
    accounts.customersByIds([...new Set(rows.map((b) => b.customerId))]),
  ]);
  return new Map(
    rows.map((b) => [
      b.id,
      {
        reference: b.reference,
        status: b.status,
        customerName: customers.get(b.customerId)?.fullName ?? null,
        tripTitle: departures.get(b.departureId)?.package.title ?? null,
        departureDate: departures.get(b.departureId)?.departureDate ?? null,
      },
    ]),
  );
}

// ---------- FR-BKG-05: change traveler details ----------

function assertChangeable(b, departure, user) {
  if (!(b.status === 'CONFIRMED' || holdActive(b))) {
    throw conflict(b.status === 'PENDING' ? 'The time to pay for this booking has ended, so it can no longer change.' : `This booking is ${b.status.toLowerCase()}, so its travelers can no longer change.`);
  }
  if (daysBefore(departure) < CHANGE_DAYS) throw conflict(MSG.changeWindow + (user.kind === 'CUSTOMER' ? MSG.callAgency : ''), { code: 'CHANGE_WINDOW_CLOSED' });
}

async function changeTravelers(reference, user, travelers) {
  const b = await findAccessible(reference, user);
  const departure = await catalog().getDeparture(b.departureId);
  assertChangeable(b, departure, user);
  if (travelers.length !== b.travelers.length) throw fieldError('travelers', MSG.sameCount);
  const own = new Set(b.travelers.map((t) => t.id));
  if (new Set(travelers.map((t) => t.id)).size !== own.size || travelers.some((t) => !own.has(t.id))) throw fieldError('travelers', MSG.notTheseTravelers);
  validateTravelers(departure, travelers);

  await prisma.$transaction(async (tx) => {
    const locked = await repo.lockById(tx, b.id);
    if (locked.status !== b.status) throw conflict(MSG.changedMeanwhile);
    await repo.updateTravelers(tx, b.id, travelers.map((t) => ({ id: t.id, ...travelerRow(t) })));
  });
  emit(Events.BOOKING_TRAVELERS_CHANGED, { actor: actorOf(user), bookingId: b.id, reference: b.reference, travelers: travelers.map((t) => t.fullName) });
  return getBooking(reference, user);
}

// ---------- FR-BKG-06: cancel, showing the refund first ----------

function assertCancellable(b, departure) {
  if (b.status !== 'PENDING' && b.status !== 'CONFIRMED') throw conflict(`This booking is ${b.status.toLowerCase()}, so it cannot be cancelled.`);
  if (daysBefore(departure) < 1) throw conflict(MSG.started);
}

// The policy in force when the booking was CREATED applies (FR-ADM-04). `db`: the caller's transaction.
// rules: from policy().rulesFor(), read before any transaction starts.
async function quoteFor(b, departure, rules, db) {
  return calculateRefund({
    amountPaid: await payments().amountPaid(b.id, db),
    departureDate: day(departure.departureDate),
    today: agencyToday(),
    rules,
  });
}

// GET /bookings/:ref/refund-quote: shown in the cancel dialog before the person confirms.
async function refundQuote(reference, user) {
  const b = await findAccessible(reference, user);
  const departure = await catalog().getDeparture(b.departureId);
  assertCancellable(b, departure);
  return quoteFor(b, departure, await policy().rulesFor(b.createdAt));
}

// Cancels in one transaction (the places are free at once: places left counts only PENDING and CONFIRMED),
// then asks M5 for the refund after the commit (a card refund calls the gateway).
// The departure and the policy are read BEFORE the transaction: inside it, every query must use `tx`, or a busy
// server could run out of database connections while transactions wait for a second one.
async function cancel(reference, user, reason) {
  const b = await findAccessible(reference, user);
  const actor = actorOf(user);
  const [departure, rules] = await Promise.all([catalog().getDeparture(b.departureId), policy().rulesFor(b.createdAt)]);
  const outcome = await withLockedBookingById(b.id, async (tx, booking) => {
    assertCancellable(booking, departure);
    const quote = await quoteFor(booking, departure, rules, tx);
    const change = await changeStatus(tx, booking, 'CANCELLED', { cancelReason: reason });
    return { booking, quote, change };
  });
  announce(outcome.change, actor);
  const refund =
    Number(outcome.quote.refundAmount) > 0 ? await payments().startRefund({ booking: outcome.booking, amount: outcome.quote.refundAmount, reason, actor }) : null;
  return { booking: await getBooking(reference, user), quote: outcome.quote, refund };
}

// ---------- Timed jobs, run by M12 ----------

// FR-BKG-08, every minute: unpaid bookings whose hold ended become EXPIRED (user "System" in the audit log).
async function expireHolds() {
  const rows = await repo.expireDueHolds(clock.now());
  for (const r of rows) announce({ bookingId: r.id, reference: r.reference, from: 'PENDING', to: 'EXPIRED' }, SYSTEM);
  return { expired: rows.length };
}

// FR-BKG-09, daily at 00:05 and at startup: trips that came back yesterday or earlier are COMPLETED, which
// allows a review (FR-REV-01). Departures that have left become DEPARTED.
async function completeFinishedTrips() {
  const today = agencyToday();
  const departed = await catalog().markDeparted(today);
  const rows = await repo.completeFinished(today, clock.now());
  for (const r of rows) announce({ bookingId: r.id, reference: r.reference, from: 'CONFIRMED', to: 'COMPLETED' }, SYSTEM);
  return { completed: rows.length, departed };
}

// ---------- For M5 (payments) ----------

// The fields a payment needs. Customers only get their own booking.
async function getBookingForPayment(reference, customerId) {
  const b = await repo.findByReference(reference);
  if (!b || b.customerId !== customerId) throw notFound(MSG.bookingNotFound);
  return b;
}

const setCheckoutSession = (bookingId, sessionId) => repo.setCheckoutSession(bookingId, sessionId);

// Run fn(tx, booking) with the booking row locked, so M5 can record a payment or refund and change the status in
// one transaction without touching M4's tables itself. booking is null when it does not exist.
const withLockedBooking = (reference, fn) => prisma.$transaction(async (tx) => fn(tx, await repo.lockByReference(tx, reference)));
const withLockedBookingById = (id, fn) => prisma.$transaction(async (tx) => fn(tx, await repo.lockById(tx, id)));

module.exports = {
  placesLeft,
  validateTravelers,
  createOnlineBooking,
  createAgentBooking,
  getBooking,
  listMine,
  listForStaff,
  countByCustomer,
  summariesByIds,
  changeTravelers,
  refundQuote,
  cancel,
  expireHolds,
  completeFinishedTrips,
  changeStatus,
  announce,
  getBookingForPayment,
  setCheckoutSession,
  withLockedBooking,
  withLockedBookingById,
  HOLD_MINUTES,
  AGENT_HOLD_HOURS,
  CHANGE_DAYS,
  MSG,
};
