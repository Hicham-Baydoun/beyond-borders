// NFR-AVA-01 planned maintenance: announced 24 h ahead, only between 00:00 and 06:00 agency time.
// The agency time zone is Asia/Beirut (UTC+2 in winter, UTC+3 in summer).
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { insideNightWindow } = require('../service');
const { localTime } = require('../../../lib/agencyTime');

const app = createApp();
const DOMAIN = '@m11maint.test';
const PW = 'Admin#2027';
const MESSAGE = 'Bookings and payments are paused for a database upgrade.';

let admin;
let agent;

async function staff(role) {
  return prisma.staffUser.create({
    data: { fullName: `Maint ${role}`, email: `${role.toLowerCase()}${DOMAIN}`, role, passwordHash: await bcrypt.hash(PW, 4) },
  });
}

async function cleanup() {
  const ids = (await prisma.staffUser.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((s) => s.id);
  await prisma.maintenanceNotice.deleteMany({ where: { createdById: { in: ids } } });
  await prisma.staffUser.deleteMany({ where: { id: { in: ids } } });
}

// Moves the staging clock, then logs in. (Logging in first and then jumping months ahead would
// correctly end the session after 30 idle minutes.)
async function loggedInAt(account, now) {
  clock.setNow(now);
  return loggedIn(account);
}

async function loggedIn(account) {
  const a = request.agent(app);
  await a.post('/api/v1/auth/login').send({ email: account.email, password: PW }).expect(200);
  return a;
}

// Mar. 10 2027, 01:00-02:00 Beirut time (UTC+2 in March before DST) = 23:00-00:00 UTC on Mar. 9.
const MAR10_0100 = '2027-03-09T23:00:00Z';
const MAR10_0200 = '2027-03-10T00:00:00Z';

beforeAll(async () => {
  await cleanup();
  admin = await staff('ADMINISTRATOR');
  agent = await staff('AGENT');
});
afterEach(() => clock.reset());
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('night window rules', () => {
  test('local time is computed in Beirut time', () => {
    expect(localTime(new Date(MAR10_0100))).toEqual({ date: '2027-03-10', minutes: 60 });
  });
  test.each([
    ['01:00-02:00', MAR10_0100, MAR10_0200, true],
    ['00:00-06:00', '2027-03-09T22:00:00Z', '2027-03-10T04:00:00Z', true],
    ['05:30-06:30', '2027-03-10T03:30:00Z', '2027-03-10T04:30:00Z', false],
    ['23:30-01:00 across midnight', '2027-03-09T21:30:00Z', MAR10_0100, false],
    ['14:00-15:00', '2027-03-10T12:00:00Z', '2027-03-10T13:00:00Z', false],
  ])('%s inside the window: %s', (_label, start, end, expected) => {
    expect(insideNightWindow(new Date(start), new Date(end))).toBe(expected);
  });
});

describe('NFR-AVA-01 maintenance notices', () => {
  const schedule = (a, body) => a.post('/api/v1/admin/maintenance').send({ startsAt: MAR10_0100, endsAt: MAR10_0200, message: MESSAGE, ...body });

  test('TC-AVA-01-02 a notice issued by Mar. 9, 01:00 for Mar. 10, 01:00-02:00 is accepted and shown in the banner', async () => {
    const a = await loggedInAt(admin, '2027-03-08T22:59:00Z'); // Mar. 9, 00:59 Beirut: just over 24 h before
    const res = await schedule(a);
    expect(res.status).toBe(201);
    expect(res.body.notice).toMatchObject({ message: MESSAGE, createdBy: { id: admin.id } });

    const banner = await request(app).get('/api/v1/maintenance/upcoming').expect(200);
    expect(banner.body.notices.map((n) => n.id)).toContain(res.body.notice.id);

    // After it ends, the banner no longer shows it.
    clock.setNow('2027-03-10T00:30:00Z');
    const later = await request(app).get('/api/v1/maintenance/upcoming').expect(200);
    expect(later.body.notices.map((n) => n.id)).not.toContain(res.body.notice.id);
  });

  test('less than 24 hours of notice is refused', async () => {
    const a = await loggedInAt(admin, '2027-03-08T23:01:00Z'); // one minute too late
    const res = await schedule(a);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least 24 hours/);
  });

  test('a window outside 00:00-06:00 is refused', async () => {
    const a = await loggedInAt(admin, '2027-03-01T10:00:00Z');
    const res = await schedule(a, { startsAt: '2027-03-10T03:30:00Z', endsAt: '2027-03-10T04:30:00Z' }); // 05:30-06:30
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/between 00:00 and 06:00/);
  });

  test('the end must be after the start, and the message must say something', async () => {
    const a = await loggedInAt(admin, '2027-03-01T10:00:00Z');
    await schedule(a, { endsAt: MAR10_0100 }).expect(400);
    const short = await schedule(a, { message: 'down' });
    expect(short.status).toBe(400);
    expect(short.body.details.message).toBeDefined();
  });

  test('the actual times are recorded and checked against the rules (the maintenance log)', async () => {
    const a = await loggedInAt(admin, '2027-03-01T10:00:00Z');
    const { body } = await schedule(a).expect(201);
    const res = await a
      .patch(`/api/v1/admin/maintenance/${body.notice.id}/actual`)
      .send({ actualStart: '2027-03-09T23:05:00Z', actualEnd: '2027-03-09T23:50:00Z' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ insideNightWindow: true, insideAnnouncedWindow: true });

    const overran = await a
      .patch(`/api/v1/admin/maintenance/${body.notice.id}/actual`)
      .send({ actualStart: '2027-03-09T23:05:00Z', actualEnd: '2027-03-10T00:20:00Z' });
    expect(overran.body).toMatchObject({ insideNightWindow: true, insideAnnouncedWindow: false });
  });

  test('a notice can be cancelled before it starts; cancelled notices leave the banner', async () => {
    const a = await loggedInAt(admin, '2027-03-01T10:00:00Z');
    const { body } = await schedule(a).expect(201);
    const later = await loggedInAt(admin, '2027-03-05T10:00:00Z');
    await later.post(`/api/v1/admin/maintenance/${body.notice.id}/cancel`).expect(200);
    const banner = await request(app).get('/api/v1/maintenance/upcoming').expect(200);
    expect(banner.body.notices.map((n) => n.id)).not.toContain(body.notice.id);
  });

  test('only administrators manage maintenance; everyone can read the banner', async () => {
    const ag = await loggedIn(agent);
    await ag.get('/api/v1/admin/maintenance').expect(403);
    await ag.post('/api/v1/admin/maintenance').send({}).expect(403);
    await request(app).get('/api/v1/admin/maintenance').expect(401);
    await request(app).get('/api/v1/maintenance/upcoming').expect(200);
  });
});
