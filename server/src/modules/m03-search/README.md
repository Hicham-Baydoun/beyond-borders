# M3 Search

**Purpose:** Searching and sorting packages, package details page, places left.

**Requirements:** FR-SRC-01 to FR-SRC-04

**API resources:** /search

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-31, KAN-33)

- `GET /search?destination=&from=&to=&maxPrice=&travelers=` (public). One SQL query for the candidates, then
  `bookings.placesLeft()` and `catalog.pricesFor()` in one batch each. The budget uses the effective BR-01 price.
- `GET /packages/:id` (public details; archived = 404 for visitors) and `GET /departures/:id` (booking page).
- Pages: `/search`, `/packages/:id`.
- Left for the team: sorting by price, date and popularity (FR-SRC-02, KAN-32; `booking.confirmedAt` is ready for
  popularity), ratings once M9 exists (`averageRating` / `reviewCount` are placeholders), the k6 test (KAN-70).
