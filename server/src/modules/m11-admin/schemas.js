// M11 request schemas.
const { z } = require('zod');

const isoDate = (field) =>
  z.string({ required_error: `Enter the ${field}.` }).datetime({ offset: true, message: `Enter the ${field} as a date and time.` });

const maintenanceCreate = z.object({
  startsAt: isoDate('start time'),
  endsAt: isoDate('end time'),
  message: z
    .string({ required_error: 'Write the message people will see.' })
    .trim()
    .min(10, 'Write a message of at least 10 characters that says what will be unavailable.')
    .max(300, 'Keep the message under 300 characters.'),
});

const maintenanceActual = z.object({ actualStart: isoDate('actual start time'), actualEnd: isoDate('actual end time') });

module.exports = {
  maintenanceCreate,
  maintenanceActual,
  idParam: z.object({ id: z.coerce.number().int().positive() }),
};
