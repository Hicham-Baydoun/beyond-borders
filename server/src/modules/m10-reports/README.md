# M10 Reports

**Purpose:** Sales and cancellation reports, PDF and CSV export.

**Requirements:** FR-REP-01 to FR-REP-03

**API resources:** /reports

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far

`GET /reports/overview?period=month|lastMonth|year` feeds the figures at the top of `/admin`
(`client/src/pages/staff/Overview.jsx`).

- Super admin: company sales, completed refunds and revenue for the period (agency dates, `TIME_ZONE`),
  the team per branch, and departures in the next 30 days.
- Branch administrator: their own branch only, never company money.
- `sales` and `netProfit` per branch are `null` and `coming` lists the tickets that fill them
  (KAN-95, KAN-96, KAN-97, KAN-98, KAN-99). Fill them in; don't remove the fields.
