// Staff dashboard figures (GET /reports/overview): the super admin sees company money and every branch;
// a branch administrator sees only their branch and no company money. Money is counted by agency date
// (Asia/Beirut). Runs against the local bbtms_test database (never the shared one).
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { periodRange } = require('../service');

const app = createApp();
const DOMAIN = '@m10overview.test';
const TAG = '(m10overview)';
const PW = 'Admin#2027';

const made = { payments: [], booking: null, departure: null, pkg: null, destination: null, customer: null };

const staffMember = async (role, over = {}) =>
  prisma.staffUser.create({
    data: {
      fullName: `Test ${role}`,
      email: `${role.toLowerCase()}${Math.random().toString(36).slice(2, 8)}${DOMAIN}`,
      role,
      passwordHash: await bcrypt.hash(PW, 4),
      ...over,
    },
  });
async function loggedIn(account) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email: account.email, password: PW }).expect(200);
  return agent;
}
const pay = (type, amount, paidOn, extra = {}) =>
  prisma.payment.create({ data: { bookingId: made.booking.id, type, amount, method: 'CARD', paidOn: new Date(paidOn), ...extra } });

let boss;
let hamra;
let hamraAdmin;
let tripoli;

async function cleanup() {
  await prisma.payment.deleteMany({ where: { booking: { customer: { email: { endsWith: DOMAIN } } } } });
  await prisma.booking.deleteMany({ where: { customer: { email: { endsWith: DOMAIN } } } });
  await prisma.customer.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.departure.deleteMany({ where: { package: { title: { endsWith: TAG } } } });
  await prisma.package.deleteMany({ where: { title: { endsWith: TAG } } });
  await prisma.destination.deleteMany({ where: { name: { endsWith: TAG } } });
  await prisma.staffUser.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: { name: { endsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  hamra = await prisma.branch.create({ data: { name: `Hamra ${TAG}`, city: 'Beirut' } });
  tripoli = await prisma.branch.create({ data: { name: `Tripoli ${TAG}`, city: 'Tripoli' } });
  boss = await staffMember('SUPER_ADMIN');
  hamraAdmin = await staffMember('ADMINISTRATOR', { branchId: hamra.id });
  await staffMember('AGENT', { branchId: hamra.id });
  await staffMember('AGENT', { branchId: hamra.id, passwordHash: null }); // invitation pending
  await staffMember('AGENT', { branchId: tripoli.id });

  made.destination = await prisma.destination.create({ data: { name: `Byblos ${TAG}`, country: 'Lebanon', description: 'Test' } });
  made.pkg = await prisma.package.create({
    data: {
      destinationId: made.destination.id,
      title: `Byblos day ${TAG}`,
      description: 'Test',
      durationDays: 1,
      pricePerPerson: 100,
      includedServices: 'Bus',
    },
  });
  made.departure = await prisma.departure.create({
    data: { packageId: made.pkg.id, departureDate: new Date('2027-03-25'), returnDate: new Date('2027-03-25'), totalPlaces: 20 },
  });
  made.customer = await prisma.customer.create({
    data: { fullName: 'Pay Er', email: `payer${DOMAIN}`, phone: '+961 70 000 000', phoneDigits: '96170000000', status: 'ACTIVE' },
  });
  made.booking = await prisma.booking.create({
    data: {
      reference: 'M10OVW',
      customerId: made.customer.id,
      departureId: made.departure.id,
      channel: 'ONLINE',
      status: 'CONFIRMED',
      pricePerPerson: 100,
      totalPrice: 1000,
      holdUntil: new Date('2027-03-01T00:00:00Z'),
    },
  });
});
afterEach(() => clock.reset());
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('periods are counted in agency dates', () => {
  test('this month, last month (also across January) and this year', () => {
    expect(periodRange('month', '2027-03-20')).toEqual({ from: '2027-03-01', to: '2027-03-20' });
    expect(periodRange('lastMonth', '2027-03-20')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(periodRange('lastMonth', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange('year', '2027-03-20')).toEqual({ from: '2027-01-01', to: '2027-03-20' });
  });
});

describe('GET /reports/overview', () => {
  test('the super admin sees company sales, refunds and revenue for the period, by Beirut date', async () => {
    clock.setNow('2027-03-31T12:00:00Z');
    const a = await loggedIn(boss);
    const before = (await a.get('/api/v1/reports/overview').expect(200)).body.money;

    await pay('PAYMENT', 1000, '2027-03-05T10:00:00Z');
    await pay('REFUND', 200, '2027-03-10T10:00:00Z', { refundStatus: 'COMPLETED' });
    await pay('REFUND', 50, '2027-03-11T10:00:00Z', { refundStatus: 'PENDING' }); // not paid back yet
    await pay('PAYMENT', 500, '2027-02-28T10:00:00Z'); // last month
    await pay('PAYMENT', 300, '2027-03-31T22:30:00Z'); // 1 April 01:30 in Beirut: next month

    const res = await a.get('/api/v1/reports/overview').expect(200);
    expect(res.body.scope).toBe('COMPANY');
    expect(res.body.period).toMatchObject({ key: 'month', from: '2027-03-01', to: '2027-03-31', timeZone: 'Asia/Beirut' });
    const m = res.body.money;
    expect(Number(m.sales) - Number(before.sales)).toBe(1000);
    expect(Number(m.refunds) - Number(before.refunds)).toBe(200);
    expect(Number(m.revenue) - Number(before.revenue)).toBe(800);
    expect(m.paidBookings - before.paidBookings).toBe(1);

    const last = await a.get('/api/v1/reports/overview?period=lastMonth').expect(200);
    expect(last.body.period).toMatchObject({ from: '2027-02-01', to: '2027-02-28' });
    expect(Number(last.body.money.sales)).toBeGreaterThanOrEqual(500);
  });

  test('the super admin sees every branch with its team; money per branch is marked as coming', async () => {
    const a = await loggedIn(boss);
    const res = await a.get('/api/v1/reports/overview').expect(200);
    const h = res.body.branches.find((b) => b.id === hamra.id);
    expect(h).toMatchObject({ administrators: 1, agents: 2, invitationsPending: 1, sales: null, netProfit: null });
    expect(res.body.branches.some((b) => b.id === tripoli.id)).toBe(true);
    expect(res.body.team.superAdmins).toBeGreaterThanOrEqual(1);
    expect(res.body.coming.map((c) => c.key)).toEqual(['branchMoney', 'grossProfit', 'netProfit']);
  });

  test('a branch administrator sees only their branch and no company money', async () => {
    const a = await loggedIn(hamraAdmin);
    const res = await a.get('/api/v1/reports/overview').expect(200);
    expect(res.body.scope).toBe('BRANCH');
    expect(res.body.money).toBeNull();
    expect(res.body.team.superAdmins).toBeNull();
    expect(res.body.branches.map((b) => b.id)).toEqual([hamra.id]);
    expect(res.body.team).toMatchObject({ openBranches: 1, administrators: 1, agents: 2, invitationsPending: 1 });
  });

  test('agents and visitors cannot open it; a bad period is explained', async () => {
    const agent = await loggedIn(await staffMember('AGENT', { branchId: tripoli.id }));
    await agent.get('/api/v1/reports/overview').expect(403);
    await request(app).get('/api/v1/reports/overview').expect(401);
    const a = await loggedIn(boss);
    const bad = await a.get('/api/v1/reports/overview?period=decade').expect(400);
    expect(bad.body.details.period[0]).toMatch(/this month/);
  });
});
