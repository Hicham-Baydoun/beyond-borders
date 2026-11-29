// FR-BKG-10: the only status changes a booking may make (SRS Section 6.3, Figure 6, Table 21).
// Every status change goes through assertTransition() and repository.changeStatus(); nothing else
// writes booking.status.
const { conflict } = require('../../lib/errors');

const TRANSITIONS = Object.freeze({
  PENDING: ['CONFIRMED', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: ['COMPLETED', 'CANCELLED'],
  CANCELLED: ['REFUNDED'],
  EXPIRED: [],
  REFUNDED: [],
  COMPLETED: [],
});

// Why a booking in this status can't change, written for the person who tried.
const FINAL_MESSAGE = {
  EXPIRED: 'This booking has expired. Create a new booking.',
  REFUNDED: 'This booking has been refunded, so it can no longer change.',
  COMPLETED: 'This trip is completed, so the booking can no longer change.',
};

const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;

function assertTransition(from, to) {
  if (canTransition(from, to)) return;
  throw conflict(
    FINAL_MESSAGE[from] ?? `This booking is ${from.toLowerCase()}, so it cannot become ${to.toLowerCase()}.`,
    { code: 'BAD_TRANSITION', from, to },
  );
}

module.exports = { TRANSITIONS, canTransition, assertTransition };
