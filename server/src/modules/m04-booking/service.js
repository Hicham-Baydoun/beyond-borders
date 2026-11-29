// M4 Booking: business rules. Other modules call these functions, never the repository.
// FR-BKG-01 online booking, FR-BKG-02 passport check, FR-BKG-03 no overbooking, FR-BKG-04 reference,
// FR-BKG-10 status changes, FR-SRC-04 places left (one source of truth, used by M2, M3 and here).
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const { protectPassport, toTravelerDto } = require('../../lib/passport');
const { isStaffRole } = require('@bb/shared');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const { totalFor, day } = require('../m02-catalog/pricing');
const { assertTransition } = require('./stateMachine');
const { generateReference } = require('./reference');
const repo = require('./repository');

// M2 also calls placesLeft() from here, so the catalog service is loaded on first use (no require cycle).
const catalog = () => require('../m02-catalog/service');

const HOLD_MINUTES = 15; // BR-02, online bookings
const REFERENCE_TRIES = 5;

const MSG = {
  departureNotFound: 'We could not find this departure. Go back to the trip and choose a date again.',
  notBookable: 'This departure can no longer be booked. Choose another date.',
  bookingNotFound: 'We could not find this booking. Check the reference and try again.',
  changedMeanwhile: 'This booking was changed by someone else a moment ago. Refresh the page and try again.',
};

const fieldError = (field, message) => badRequest(message, { [field]: [message] });
const usDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// ---------- Places left (FR-SRC-04) ----------

// Map(departureId -> places left), counted now. `db` lets the booking lock use its own transaction.
const placesLeft = (departureIds, db) => repo.placesLeft(departureIds, clock.now(), db);

// ---------- FR-BKG-02 and the checks the shared schema can't do ----------

// Used by online bookings now, and by agent bookings (FR-BKG-07) and traveler changes (FR-BKG-05) later.
// An expiry exactly on the return date is accepted (TC-BKG-02-02).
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

const STATUS_EVENTS = { CONFIRMED: Events.BOOKING_CONFIRMED, CANCELLED: Events.BOOKING_CANCELLED, EXPIRED: Events.BOOKING_EXPIRED };

// One audit entry per change (BOOKING_STATUS_CHANGED), plus the specific event other modules listen to.
function announce(change, actor = null) {
  emit(Events.BOOKING_STATUS_CHANGED, { ...change, actor });
  if (STATUS_EVENTS[change.to]) emit(STATUS_EVENTS[change.to], { ...change, actor });
}

// ---------- FR-BKG-01 + 03 + 04: create an online booking ----------

function bookableOrFail(departure, today) {
  if (!departure) throw notFound(MSG.departureNotFound);
  const pkg = departure.package;
  if (departure.status !== 'OPEN' || departure.departureDate <= today || pkg.status !== 'ACTIVE' || pkg.destination.status !== 'ACTIVE') {
    throw conflict(MSG.notBookable);
  }
}

// customer: the logged-in user ({ id, name }). input: validated by bookingCreateSchema.
async function createOnlineBooking(customer, { departureId, travelers }) {
  const today = agencyToday();
  const before = await catalog().getDeparture(departureId);
  bookableOrFail(before, today);
  validateTravelers(before, travelers, today);

  const price = await catalog().priceFor(departureId, today); // BR-01, frozen on the booking below
  const travelerRows = travelers.map((t) => ({
    fullName: t.fullName,
    dateOfBirth: new Date(`${t.dateOfBirth}T00:00:00Z`),
    passportExpiry: new Date(`${t.passportExpiry}T00:00:00Z`),
    ...protectPassport(t.passportNo), // encrypted; only the last 3 characters in clear (NFR-SEC-03)
  }));

  for (let attempt = 1; ; attempt += 1) {
    try {
      const booking = await prisma.$transaction(async (tx) => {
        // FR-BKG-03: lock the departure, re-check it, count places with the same transaction, then insert.
        if (!(await repo.lockDeparture(tx, departureId))) throw notFound(MSG.departureNotFound);
        bookableOrFail(await catalog().getDeparture(departureId), today);
        const left = (await placesLeft([departureId], tx)).get(departureId) ?? 0;
        if (left < travelers.length) {
          throw conflict(
            left === 0 ? 'This departure is full. Choose another date.' : `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this departure.`,
            { code: 'NOT_ENOUGH_PLACES', placesLeft: left },
          );
        }
        const now = clock.now();
        return repo.createBooking(
          tx,
          {
            reference: generateReference(),
            customerId: customer.id,
            departureId,
            channel: 'ONLINE',
            status: 'PENDING',
            pricePerPerson: price.pricePerPerson,
            totalPrice: totalFor(price.pricePerPerson, travelers.length),
            holdUntil: new Date(now.getTime() + HOLD_MINUTES * 60_000),
          },
          travelerRows,
        );
      });
      emit(Events.BOOKING_CREATED, { bookingId: booking.id, reference: booking.reference, customerId: customer.id, channel: 'ONLINE' });
      return summaryDto(booking);
    } catch (err) {
      // FR-BKG-04: a reference clash (extremely rare) rolls the transaction back; try again with a new code.
      const clash = err?.code === 'P2002' && String(err.meta?.target ?? '').includes('reference');
      if (!clash || attempt >= REFERENCE_TRIES) throw err;
    }
  }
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

// ---------- Reading a booking ----------

// GET /bookings/:ref. Customers see only their own (anything else looks like it does not exist);
// staff see any booking (branch limits arrive with KAN-95). Passports go through toTravelerDto().
async function getBooking(reference, user) {
  const b = await repo.findByReference(reference);
  const own = b && user.kind === 'CUSTOMER' && b.customerId === user.id;
  if (!b || !(own || isStaffRole(user.role))) throw notFound(MSG.bookingNotFound);
  const departure = await catalog().getDeparture(b.departureId);
  const holdMs = b.status === 'PENDING' ? b.holdUntil.getTime() - clock.now().getTime() : 0;
  return {
    ...summaryDto(b),
    holdActive: holdMs > 0,
    // The countdown starts from the server's clock, so it stays right when testers move the staging clock.
    holdSecondsLeft: Math.max(0, Math.floor(holdMs / 1000)),
    channel: b.channel,
    createdAt: b.createdAt,
    confirmedAt: b.confirmedAt,
    departure: {
      id: departure.id,
      departureDate: departure.departureDate,
      returnDate: departure.returnDate,
      package: { id: departure.package.id, title: departure.package.title, destination: departure.package.destination },
    },
    travelers: b.travelers.map((t) => toTravelerDto({ ...t, dateOfBirth: day(t.dateOfBirth), passportExpiry: day(t.passportExpiry) }, user.role)),
  };
}

// ---------- For M5 (payments) ----------

// The fields a payment needs. Customers only get their own booking.
async function getBookingForPayment(reference, customerId) {
  const b = await repo.findByReference(reference);
  if (!b || b.customerId !== customerId) throw notFound(MSG.bookingNotFound);
  return b;
}

const setCheckoutSession = (bookingId, sessionId) => repo.setCheckoutSession(bookingId, sessionId);

// Runs fn(tx, booking) with the booking row locked, so M5 can record a payment and change the status in one
// transaction without touching M4's tables itself. booking is null when the reference is unknown.
const withLockedBooking = (reference, fn) => prisma.$transaction(async (tx) => fn(tx, await repo.lockByReference(tx, reference)));

module.exports = {
  placesLeft,
  validateTravelers,
  createOnlineBooking,
  getBooking,
  changeStatus,
  announce,
  getBookingForPayment,
  setCheckoutSession,
  withLockedBooking,
  HOLD_MINUTES,
  MSG,
};
