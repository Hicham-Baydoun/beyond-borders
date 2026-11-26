# M11 Administration and Audit

**Purpose:** Audit log, cancellation policy, planned-maintenance notices.

**Requirements:** FR-ADM-01, FR-ADM-02, FR-ADM-04, NFR-AVA-01 (maintenance notices)

**API resources:** /admin, /maintenance/upcoming (public, read by the site-wide banner)

**Maintenance rules (NFR-AVA-01):** announced at least 24 h ahead; start and end between 00:00 and 06:00
agency time (`TIME_ZONE`, default Asia/Beirut) on the same night; actual times are recorded afterwards.

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.
