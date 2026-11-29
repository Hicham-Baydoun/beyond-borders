// M5 Payment: turns HTTP requests into service calls.
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  checkout: handle(async (req, res) => {
    res.json(await service.startCheckout(req.user, req.body.reference));
  }),

  // Answers 200 quickly for every verified event, so Stripe stops retrying it.
  webhook: handle(async (req, res) => {
    const result = await service.handleWebhook(req.rawBody, req.headers['stripe-signature']);
    res.json({ received: true, result });
  }),
};
