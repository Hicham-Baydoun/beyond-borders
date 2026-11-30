// M5 Payment: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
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

  recordOffice: handle(async (req, res) => {
    const result = await service.recordOfficePayment(actor(req), req.body);
    res.status(201).json({ ...result, message: `Payment recorded. Booking ${req.body.reference} is confirmed.` });
  }),

  listRefunds: handle(async (req, res) => {
    res.json({ refunds: await service.listRefunds(req.query) });
  }),

  completeRefund: handle(async (req, res) => {
    const refund = await service.completeOfficeRefund(req.params.id, req.body, actor(req));
    res.json({ refund, message: 'Refund recorded as paid.' });
  }),
};
