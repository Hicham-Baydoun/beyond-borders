// M4 Booking: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const service = require('./service');

const money = (v) => `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isCustomer = (req) => req.user.role === 'CUSTOMER';

// What the cancellation means for the money, in one sentence (FR-BKG-06).
function cancelMessage({ quote, refund }) {
  if (!refund) {
    return Number(quote.amountPaid) > 0
      ? `The booking is cancelled. Under the cancellation policy no refund is due ${quote.daysBefore} days before departure.`
      : 'The booking is cancelled. Nothing was paid, so there is no refund.';
  }
  const how = refund.method === 'CARD' ? 'to the card used for payment' : refund.method === 'CASH' ? 'in cash at the agency' : 'by bank transfer';
  return `The booking is cancelled. A refund of ${money(refund.amount)} (${quote.percent}% of ${money(quote.amountPaid)}) will be paid ${how}.`;
}

module.exports = {
  list: handle(async (req, res) => {
    const bookings = isCustomer(req) ? await service.listMine(req.user) : await service.listForStaff(req.query);
    res.json({ bookings });
  }),

  create: handle(async (req, res) => {
    if (isCustomer(req)) {
      const booking = await service.createOnlineBooking(req.user, req.body);
      return res.status(201).json({
        booking,
        message: `Your places are held for ${service.HOLD_MINUTES} minutes. Pay before then to confirm the booking.`,
      });
    }
    const booking = await service.createAgentBooking(actor(req), req.body);
    res.status(201).json({
      booking,
      message: `Booking ${booking.reference} is held for ${service.AGENT_HOLD_HOURS} hours. Record the payment to confirm it.`,
    });
  }),

  get: handle(async (req, res) => {
    res.json({ booking: await service.getBooking(req.params.ref, req.user) });
  }),

  changeTravelers: handle(async (req, res) => {
    const booking = await service.changeTravelers(req.params.ref, req.user, req.body.travelers);
    res.json({ booking, message: 'Traveler details saved.' });
  }),

  refundQuote: handle(async (req, res) => {
    res.json({ quote: await service.refundQuote(req.params.ref, req.user) });
  }),

  cancel: handle(async (req, res) => {
    const result = await service.cancel(req.params.ref, req.user, req.body.reason);
    res.json({ ...result, message: cancelMessage(result) });
  }),
};
