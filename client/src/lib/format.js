// Calendar dates from the API ('YYYY-MM-DD', no time zone) shown the same for everyone.
// Kept free of React so it can be tested with node:test.

const fmt = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts });
const dayFmt = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const shortFmt = fmt({ day: 'numeric', month: 'short' });
const weekdayFmt = fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const asDate = (iso) => new Date(`${iso}T00:00:00Z`);

// "12 Jun 2027"
export const formatDay = (iso) => dayFmt.format(asDate(iso));

// "Sat, 12 Jun 2027"
export const formatWeekday = (iso) => weekdayFmt.format(asDate(iso));

// "12 Jun to 16 Jun 2027", or across years "28 Dec 2027 to 3 Jan 2028"
export function formatRange(from, to) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${sameYear ? shortFmt.format(asDate(from)) : formatDay(from)} to ${formatDay(to)}`;
}

// Whole nights between two calendar dates.
export const nightsBetween = (from, to) => Math.round((asDate(to) - asDate(from)) / 86_400_000);
