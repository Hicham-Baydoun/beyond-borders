# M4 Booking

**Purpose:** Creating a booking with a row lock, holds, price (BR-01), traveler changes, cancellation, refund amount, status changes.

**Requirements:** FR-BKG-01 to FR-BKG-10; BR-01, BR-02, BR-04, BR-05

**API resources:** /bookings

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-34 to KAN-44)

- **Places left (FR-SRC-04):** `bookings.placesLeft(ids)`. Counts CONFIRMED bookings and PENDING ones whose hold
  has not ended, so an ended hold frees its places at once, even before the expiry job runs.
- **No overbooking (FR-BKG-03):** `placeBooking()` (online and agent) locks the departure row (`FOR UPDATE`),
  re-checks it, counts places in the same transaction, then inserts. Race tests run 20 rounds against real PostgreSQL.
- **Status changes (FR-BKG-10):** only through `stateMachine.js` + `changeStatus(tx, booking, to)`; emit with
  `announce(change, actor)` after the commit. Other modules (M5) use `withLockedBooking(reference, fn)` or
  `withLockedBookingById(id, fn)`.
- **Agent bookings (FR-BKG-07):** `POST /bookings` with `customerId` from staff: 24-hour hold, "Created by".
- **My Bookings and traveler changes (FR-BKG-05):** `GET /bookings` (customers: their own; staff: all, with
  `?q=` reference or customer, `?status=`, `?customerId=`), `PATCH /bookings/:ref/travelers` until 7 days before.
- **Cancel (FR-BKG-06):** `GET /bookings/:ref/refund-quote`, then `POST /bookings/:ref/cancel { reason }`.
  `refund.js` is the pure calculation; the policy in force when the booking was created comes from
  `admin.rulesFor(createdAt)` (M11); the refund itself is started in M5 (`payments.startRefund`).
- **Jobs (M12):** `expireHolds()` every minute (FR-BKG-08), `completeFinishedTrips()` daily at 00:05 and at
  startup (FR-BKG-09, also marks departures DEPARTED).
- Pages: `/book/:departureId`, `/bookings/:ref`, `/my-bookings`; staff `/agent/bookings`, `/agent/bookings/new`,
  `/agent/bookings/:ref`.
- Left for the team: branch on bookings (KAN-95).
