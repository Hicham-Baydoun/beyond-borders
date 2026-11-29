# M5 Payment and Refund

**Purpose:** Gateway checkout and webhook, office payments, card and office refunds.

**Requirements:** FR-PAY-01 to FR-PAY-04, FR-PAY-06; BR-03

**API resources:** /payments, /payments/webhook

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-45, KAN-47)

- `src/adapters/paymentGateway.js` is the only file that imports `stripe`. Set `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` (test mode) in `server/.env`; without them checkout answers 503 "not set up".
- `POST /payments/checkout` sends the customer to Stripe Checkout for the full total (FR-PAY-02).
- `POST /payments/webhook` (no session; the Stripe signature is the authentication) confirms the booking in one
  transaction, once per payment intent. Paid too late or the wrong amount: recorded, refunded automatically, and
  `payment.late` is emitted for the admin.
- Local testing: `stripe listen --forward-to localhost:4000/api/v1/payments/webhook`, card 4242 4242 4242 4242.
- Pages: `/payment/success` (polls until confirmed, never confirms from the browser), `/payment/cancelled`.
- Left for the team: cash and transfer payments (KAN-48), refunds (KAN-49), invoices (KAN-50).
