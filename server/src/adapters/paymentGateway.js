// Payment gateway adapter (FR-PAY-01, SRS Section 8.2). The ONLY file that imports `stripe`,
// so the gateway can be swapped without touching the payment module.
//
// Card numbers never reach BBTMS: the customer types them on Stripe's hosted Checkout page, and we only
// receive the result, through a signed webhook.
const Stripe = require('stripe');
const env = require('../config/env');

let client;
// verifyWebhook only needs the webhook secret; the API key is required for creating sessions and refunds.
const stripe = () => (client ??= new Stripe(env.STRIPE_SECRET_KEY ?? 'sk_test_not_configured'));

const isConfigured = () => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);

// Stripe Checkout sessions must stay open at least 30 minutes, longer than our 15-minute hold;
// the webhook re-checks the hold (FR-PAY-03).
const MIN_SESSION_SECONDS = 31 * 60;

// Returns { id, url }. amountCents: the booking's full total (FR-PAY-02).
async function createCheckout({ reference, amountCents, currency, successUrl, cancelUrl, customerEmail }) {
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: { currency, unit_amount: amountCents, product_data: { name: `Beyond Borders Travel, booking ${reference}` } },
      },
    ],
    customer_email: customerEmail,
    metadata: { bookingReference: reference },
    payment_intent_data: { metadata: { bookingReference: reference } },
    success_url: successUrl,
    cancel_url: cancelUrl,
    expires_at: Math.floor(Date.now() / 1000) + MIN_SESSION_SECONDS,
  });
  return { id: session.id, url: session.url };
}

// Full or partial refund of a card payment. Returns { id, status } ('succeeded', 'pending' or 'failed').
async function refund(paymentIntentId, amountCents) {
  const r = await stripe().refunds.create({ payment_intent: paymentIntentId, amount: amountCents });
  return { id: r.id, status: r.status };
}

// Checks Stripe's signature on the exact bytes received. Throws when the signature is missing or wrong.
function verifyWebhook(rawBody, signature) {
  return stripe().webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
}

module.exports = { isConfigured, createCheckout, refund, verifyWebhook };
