// Agency dates and times (env.TIME_ZONE, Asia/Beirut by default), for every module that needs
// "which day is it at the agency": reports, maintenance windows, booking cut-offs.
const env = require('../config/env');
const clock = require('./clock');

// Local calendar date ('YYYY-MM-DD') and minutes after midnight of an instant, in the agency's time zone.
function localTime(date, timeZone = env.TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// Today at the agency, as 'YYYY-MM-DD', from the staging clock.
const agencyToday = () => localTime(clock.now()).date;

module.exports = { localTime, agencyToday };
