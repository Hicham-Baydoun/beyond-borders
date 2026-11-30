# M7 Customers

**Purpose:** Customer records created by agents, customer search, booking history.

**Requirements:** FR-CUS-01 to FR-CUS-03

**API resources:** /customers (agents and administrators only)

The customer table belongs to M1, so M7 has no tables: it calls `accounts.createCustomerByStaff`,
`getCustomer`, `updateCustomer` and `searchCustomers`, and adds booking counts from M4.

## Built so far (KAN-53, KAN-54)

- `POST /customers`: an ACTIVE customer with no password; they get a set-password link valid for 72 hours.
  A taken email answers 409 with the existing `customerId`.
- `PATCH /customers/:id`, `GET /customers/:id`.
- `GET /customers?search=`: name or email (partial, any case) or phone (6+ digits, with or without +961 and
  spaces); at most 20 results. An empty search lists the newest customers.
- Pages: `/agent/customers`, `/agent/customers/:id` (details and booking history).
- Left for the team: the customer booking history requirement in full (KAN-55).

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.
