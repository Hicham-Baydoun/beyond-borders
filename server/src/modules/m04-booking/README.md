# M4 Booking

**Purpose:** Creating a booking with a row lock, holds, price (BR-01), traveler changes, cancellation, refund amount, status changes.

**Requirements:** FR-BKG-01 to FR-BKG-10; BR-01, BR-02, BR-04, BR-05

**API resources:** /bookings

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-34 to KAN-38, KAN-44)

- **Places left (FR-SRC-04):** `bookings.placesLeft(ids)`. Counts CONFIRMED bookings and PENDING ones whose hold
  has not ended, so an ended hold frees its places at once, even before the expiry job runs.
- **No overbooking (FR-BKG-03):** `createOnlineBooking()` locks the departure row (`FOR UPDATE`), re-checks it,
  counts places in the same transaction, then inserts. Race tests run 20 rounds against real PostgreSQL.
- **Status changes (FR-BKG-10):** only through `stateMachine.js` + `changeStatus(tx, booking, to)`; emit with
  `announce(change)` after the commit. Other modules (M5) use `withLockedBooking(reference, fn)`.
- `validateTravelers()` (FR-BKG-02) is ready for agent bookings and traveler changes.
- Pages: `/book/:departureId`, `/bookings/:ref`.
- Left for the team: My bookings and traveler changes (KAN-39), cancel with refund (KAN-40), agent bookings
  (KAN-41), the expiry and completion jobs (`expireHolds()`, `completeFinishedTrips()`, KAN-42/43; the scheduler
  calls them as soon as they exist), branch on bookings (KAN-95).
