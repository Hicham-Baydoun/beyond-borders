// M11 Administration and Audit: database access through Prisma. Only this module's tables
// (audit_log_entry, cancellation_rule, maintenance_notice).
const prisma = require('../../lib/prisma');

// ---------- Maintenance notices (NFR-AVA-01) ----------

const noticeFields = {
  id: true,
  startsAt: true,
  endsAt: true,
  message: true,
  createdAt: true,
  cancelledAt: true,
  actualStart: true,
  actualEnd: true,
  createdBy: { select: { id: true, fullName: true } },
};

const createNotice = (data) => prisma.maintenanceNotice.create({ data, select: noticeFields });

const findNotice = (id) => prisma.maintenanceNotice.findUnique({ where: { id }, select: noticeFields });

const listNotices = () => prisma.maintenanceNotice.findMany({ select: noticeFields, orderBy: { startsAt: 'desc' }, take: 50 });

// Not cancelled, not over yet, and starting before `until`.
const listUpcomingNotices = (now, until) =>
  prisma.maintenanceNotice.findMany({
    where: { cancelledAt: null, endsAt: { gt: now }, startsAt: { lte: until } },
    select: { id: true, startsAt: true, endsAt: true, message: true },
    orderBy: { startsAt: 'asc' },
  });

const updateNotice = (id, data) => prisma.maintenanceNotice.update({ where: { id }, data, select: noticeFields });

// ---------- Cancellation policy (Table 20, FR-ADM-04) ----------

// The rule set in force at `at`: every row sharing the latest validFrom that is not after `at`.
async function findRulesAt(at) {
  const latest = await prisma.cancellationRule.findFirst({ where: { validFrom: { lte: at } }, orderBy: { validFrom: 'desc' }, select: { validFrom: true } });
  if (!latest) return [];
  return prisma.cancellationRule.findMany({ where: { validFrom: latest.validFrom }, orderBy: { minDaysBefore: 'desc' } });
}

module.exports = { createNotice, findNotice, listNotices, listUpcomingNotices, updateNotice, findRulesAt };
