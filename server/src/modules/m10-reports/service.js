// M10 Reports: business rules. Other modules call these functions, never the repository.
//
// overview(): the figures on the staff dashboard (/admin). Super admins see the whole company and every
// branch; a branch administrator sees only their own branch. Branch money and profit are not available
// yet, and the answer says which ticket brings each one, so the page never shows a made-up number:
// - money per branch needs bookings to record their branch (KAN-95, KAN-96);
// - gross profit needs the trip cost per traveler (KAN-97);
// - net profit also needs branch expenses (KAN-98); the full report is KAN-99.
const env = require('../../config/env');
const clock = require('../../lib/clock');
const accounts = require('../m01-accounts/service');
const repo = require('./repository');

// Today's date in the agency's time zone, as 'YYYY-MM-DD'.
function agencyToday(now = clock.now(), timeZone = env.TIME_ZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const pad = (n) => String(n).padStart(2, '0');
const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12

// period: 'month' (this month so far), 'lastMonth' (all of last month) or 'year' (this year so far).
function periodRange(period, today) {
  const [y, m] = today.split('-').map(Number);
  if (period === 'lastMonth') {
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    return { from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(lastDayOf(ly, lm))}` };
  }
  if (period === 'year') return { from: `${y}-01-01`, to: today };
  return { from: `${y}-${pad(m)}-01`, to: today };
}

const COMING = [
  { key: 'branchMoney', label: 'Sales and refunds per branch', needs: 'Bookings record their branch', tickets: ['KAN-95', 'KAN-96'] },
  { key: 'grossProfit', label: 'Gross profit', needs: 'Trip cost per traveler on each departure', tickets: ['KAN-97'] },
  { key: 'netProfit', label: 'Net profit', needs: 'Branch expenses (rent, salaries)', tickets: ['KAN-98', 'KAN-99'] },
];

async function overview(user, { period = 'month' } = {}) {
  const today = agencyToday();
  const range = periodRange(period, today);
  const isSuper = accounts.branchScope(user) === null;

  const [teams, money, departuresNext30Days] = await Promise.all([
    accounts.branchTeams(user),
    // Company money only for head office: a branch administrator must not see other branches' sales,
    // and money cannot be split by branch until KAN-95.
    isSuper ? repo.moneyBetween(range.from, range.to, env.TIME_ZONE) : null,
    repo.departuresSoon(today, 30),
  ]);

  const open = teams.branches.filter((b) => b.active);
  const sum = (key) => open.reduce((n, b) => n + b[key], 0);

  return {
    scope: isSuper ? 'COMPANY' : 'BRANCH',
    period: { key: period, ...range, timeZone: env.TIME_ZONE },
    money: money && {
      sales: money.sales,
      refunds: money.refunds,
      revenue: (Number(money.sales) - Number(money.refunds)).toFixed(2),
      paidBookings: money.paidBookings,
      currency: 'USD',
    },
    team: {
      openBranches: open.length,
      superAdmins: teams.superAdmins,
      administrators: sum('administrators'),
      agents: sum('agents'),
      invitationsPending: sum('invitationsPending'),
    },
    departuresNext30Days,
    branches: teams.branches.map((b) => ({
      id: b.id,
      name: b.name,
      city: b.city,
      active: b.active,
      administrators: b.administrators,
      agents: b.agents,
      invitationsPending: b.invitationsPending,
      sales: null, // KAN-95, KAN-96
      netProfit: null, // KAN-97, KAN-98, KAN-99
    })),
    coming: COMING,
  };
}

module.exports = { overview, periodRange, agencyToday };
