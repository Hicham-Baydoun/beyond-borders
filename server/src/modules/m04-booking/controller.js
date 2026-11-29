// M4 Booking: turns HTTP requests into service calls.
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  create: handle(async (req, res) => {
    const booking = await service.createOnlineBooking(req.user, req.body);
    res.status(201).json({
      booking,
      message: `Your places are held for ${service.HOLD_MINUTES} minutes. Pay before then to confirm the booking.`,
    });
  }),

  get: handle(async (req, res) => {
    res.json({ booking: await service.getBooking(req.params.ref, req.user) });
  }),
};
