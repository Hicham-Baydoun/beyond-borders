// Dates shown and entered in the agency's time zone (Asia/Beirut), whatever the viewer's computer uses.
// Kept free of React so it can be tested with node:test.
import shared from '@bb/shared';

export const { AGENCY_TIME_ZONE } = shared;

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: AGENCY_TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const timeOnly = new Intl.DateTimeFormat('en-GB', { timeZone: AGENCY_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

// "Wed 10 Mar, 01:00-02:00"
export function formatWindow(startsAt, endsAt) {
  return `${fmt.format(new Date(startsAt))}-${timeOnly.format(new Date(endsAt))}`;
}

// Offset of the agency zone from UTC, in minutes, at a given instant (handles summer time).
function offsetMinutes(instant) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: AGENCY_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((asUtc - Math.floor(instant.getTime() / 60000) * 60000) / 60000);
}

// "2027-03-10" + "01:00" in agency time -> ISO instant "2027-03-09T23:00:00.000Z".
export function agencyDateTimeToIso(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const first = new Date(guess.getTime() - offsetMinutes(guess) * 60000);
  // Second pass in case the offset differs at the real instant (summer-time change night).
  return new Date(guess.getTime() - offsetMinutes(first) * 60000).toISOString();
}
