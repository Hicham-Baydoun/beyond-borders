# M2 Catalog

**Purpose:** Destinations, photos, packages, departures, seasonal prices and promotions; cancelling a departure.

**Requirements:** FR-CAT-01 to FR-CAT-05

**API resources:** /destinations, /packages, /departures

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-26 to KAN-29)

- Destinations (archive/restore, never deleted) and photos: `POST /destinations/:id/photos` (field `photos`, JPG/PNG,
  5 MB, type checked from the file's bytes), served by `GET /photos/:id`. Files go through `src/adapters/storage.js`.
- Packages, departures (date in the future by the staging clock; places can't drop below what is held) and price rules.
- **BR-01:** `pricing.js` `computePrice()` is a pure, unit-tested function. Other modules call
  `catalog.priceFor(departureId, bookingDate)` or `catalog.pricesFor(ids, bookingDate)` (one query for many).
- Admin pages: `/admin/catalog` and `/admin/catalog/packages/:id`.
- Every change emits `catalog.changed` for the audit log (FR-ADM-01).
- Left for the team: cancel a departure with refunds (FR-CAT-05, KAN-30); trip cost per traveler (KAN-97).
