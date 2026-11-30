// M11 Administration and Audit: business rules. Other modules call these functions, never the repository.
const clock = require('../../lib/clock');
const { localTime } = require('../../lib/agencyTime');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const repo = require('./repository');

// ---------- Maintenance notices (NFR-AVA-01) ----------
// Planned maintenance is announced at least 24 hours ahead and happens between 00:00 and 06:00
// in the agency's time zone (env.TIME_ZONE, Asia/Beirut). Downtime inside an announced window does
// not count against the 99% monthly availability target (432 minutes in a 30-day month).

const NOTICE_HOURS = 24;
const WINDOW_END_MINUTES = 6 * 60; // 06:00
const BANNER_DAYS = 7; // the site banner shows maintenance that starts within the next week
const HOUR = 3_600_000;

// True when [start, end] lies inside 00:00-06:00 of one local night.
function insideNightWindow(start, end) {
  const s = localTime(start);
  const e = localTime(end);
  return s.date === e.date && s.minutes < WINDOW_END_MINUTES && e.minutes <= WINDOW_END_MINUTES;
}

const MSG = {
  order: 'The end time must be after the start time.',
  notice: `Announce maintenance at least ${NOTICE_HOURS} hours before it starts. Choose a later night.`,
  window: 'Maintenance must start and end between 00:00 and 06:00 (agency time) on the same night.',
  notFound: 'We could not find this maintenance notice. Refresh the list and try again.',
  cancelled: 'This maintenance was cancelled, so there is nothing to record.',
  alreadyStarted: 'This maintenance has already started, so it can no longer be cancelled. Record the actual times instead.',
};

// TC-AVA-01-02: the notice for Mar. 10, 01:00-02:00 must exist by Mar. 9, 01:00.
async function scheduleMaintenance({ startsAt, endsAt, message }, actor) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const now = clock.now();
  if (end <= start) throw badRequest(MSG.order, { endsAt: [MSG.order] });
  if (start.getTime() - now.getTime() < NOTICE_HOURS * HOUR) throw badRequest(MSG.notice, { startsAt: [MSG.notice] });
  if (!insideNightWindow(start, end)) throw badRequest(MSG.window, { startsAt: [MSG.window] });
  const notice = await repo.createNotice({ startsAt: start, endsAt: end, message, createdById: actor.id, createdAt: now });
  emit(Events.MAINTENANCE_SCHEDULED, { actor, noticeId: notice.id, startsAt: start, endsAt: end });
  return notice;
}

const listMaintenance = () => repo.listNotices();

// For the site-wide banner: not cancelled, not ended, and starting within a week.
function upcomingMaintenance() {
  const now = clock.now();
  return repo.listUpcomingNotices(now, new Date(now.getTime() + BANNER_DAYS * 24 * HOUR));
}

async function findNoticeOrFail(id) {
  const notice = await repo.findNotice(id);
  if (!notice) throw notFound(MSG.notFound);
  return notice;
}

async function cancelMaintenance(id) {
  const notice = await findNoticeOrFail(id);
  if (notice.cancelledAt) return notice;
  if (notice.startsAt <= clock.now()) throw conflict(MSG.alreadyStarted);
  return repo.updateNotice(id, { cancelledAt: clock.now() });
}

// The maintenance log: what really happened, and whether it stayed inside the rules
// (for the monthly availability report, TC-AVA-01-02).
async function recordActualMaintenance(id, { actualStart, actualEnd }) {
  const notice = await findNoticeOrFail(id);
  if (notice.cancelledAt) throw conflict(MSG.cancelled);
  const start = new Date(actualStart);
  const end = new Date(actualEnd);
  if (end <= start) throw badRequest(MSG.order, { actualEnd: [MSG.order] });
  const updated = await repo.updateNotice(id, { actualStart: start, actualEnd: end });
  return {
    notice: updated,
    insideNightWindow: insideNightWindow(start, end),
    insideAnnouncedWindow: start >= notice.startsAt && end <= notice.endsAt,
  };
}

// ---------- Cancellation policy (Table 20) ----------
// A booking keeps the policy that was in force when it was CREATED (FR-ADM-04): a later change never
// lowers or raises the refund of an existing booking. Editing the policy is FR-ADM-04 (KAN-67).

// SRS Table 20, used only if the table is empty (a fresh database before `db:seed`).
const DEFAULT_RULES = Object.freeze([
  { minDaysBefore: 30, maxDaysBefore: null, refundPercent: 90 },
  { minDaysBefore: 15, maxDaysBefore: 29, refundPercent: 50 },
  { minDaysBefore: 0, maxDaysBefore: 14, refundPercent: 0 },
]);

async function rulesFor(bookingCreatedAt) {
  const rows = await repo.findRulesAt(bookingCreatedAt);
  const rules = rows.length ? rows : DEFAULT_RULES;
  return rules.map(({ minDaysBefore, maxDaysBefore, refundPercent }) => ({ minDaysBefore, maxDaysBefore, refundPercent }));
}

module.exports = {
  rulesFor,
  DEFAULT_RULES,
  scheduleMaintenance,
  listMaintenance,
  upcomingMaintenance,
  cancelMaintenance,
  recordActualMaintenance,
  insideNightWindow,
};
