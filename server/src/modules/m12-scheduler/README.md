# M12 Scheduler

**Purpose:** Expiring holds (every minute), completing bookings and sending reminders (daily), retrying emails (every 10 minutes), starting backups.

**Requirements:** FR-BKG-08, FR-BKG-09, FR-NOT-04, FR-ADM-03

**API resources:** (none - timed jobs only)

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-69)

- Jobs never overlap, log start, end and result, and call the owning module's service. A job whose service
  function does not exist yet is skipped and names its ticket.
- Staging only (`ALLOW_CLOCK_CONTROL=true`): `POST /api/v1/test/jobs/:name/run`, together with `POST /api/v1/test/clock`.
