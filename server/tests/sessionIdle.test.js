// NFR-SEC-04: automatic logout after 30 minutes without activity, measured on the staging clock.
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const prisma = require('../src/lib/prisma');
const clock = require('../src/lib/clock');

const app = createApp();
const DOMAIN = '@idle.test';
const PW = 'Travel2027';
const MIN = 60_000;

let customer;
let start; // "10:00" of the test case, in real milliseconds
const at = (minutes) => clock.setNow(new Date(start + minutes * MIN).toISOString());

beforeAll(async () => {
  await prisma.customer.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  customer = await prisma.customer.create({
    data: {
      fullName: 'Idle Rana', email: `rana${DOMAIN}`, phone: '+961 1', phoneDigits: '9611',
      status: 'ACTIVE', passwordHash: await bcrypt.hash(PW, 4),
    },
  });
});
afterEach(() => clock.reset());
afterAll(async () => {
  await prisma.customer.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
});

async function loginAt10() {
  start = Date.now() + 24 * 60 * MIN; // tomorrow, so moving the clock forward is always valid
  at(0);
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email: customer.email, password: PW }).expect(200);
  return agent;
}

test('TC-SEC-04-01 a request at 10:29 keeps the session; 31 idle minutes later it has ended', async () => {
  const agent = await loginAt10();

  at(29); // 10:29: still logged in, and the timer restarts
  await agent.get('/api/v1/auth/me').expect(200);

  at(59); // 10:59: 30 minutes after 10:29, not more, so still fine
  await agent.get('/api/v1/auth/me').expect(200);

  at(90); // 11:30: 31 idle minutes after 10:59
  const res = await agent.get('/api/v1/auth/me');
  expect(res.status).toBe(401);
  expect(res.body.details.code).toBe('SESSION_EXPIRED');
  expect(res.body.error).toMatch(/30 minutes without activity/);

  // The session is gone for good: going back in time does not bring it back.
  at(91);
  const after = await agent.get('/api/v1/auth/me');
  expect(after.status).toBe(401);
  expect(after.body.details).toBeUndefined();
});

test('without any request, 31 minutes after login the session has expired', async () => {
  const agent = await loginAt10();
  at(31);
  const res = await agent.get('/api/v1/auth/me');
  expect(res.status).toBe(401);
  expect(res.body.details.code).toBe('SESSION_EXPIRED');
});

test('public pages keep working for an expired visitor (no error, just logged out)', async () => {
  const agent = await loginAt10();
  at(45);
  await agent.get('/api/v1/health').expect(200);
  await agent.get('/api/v1/auth/me').expect(401);
});

test('the session cookie is HttpOnly, SameSite=Lax and lasts 30 minutes', async () => {
  const res = await request(app).post('/api/v1/auth/login').send({ email: customer.email, password: PW }).expect(200);
  const cookie = res.headers['set-cookie'].find((c) => c.startsWith('bbtms.sid='));
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  const expires = new Date(cookie.match(/Expires=([^;]+)/i)[1]).getTime();
  expect(Math.abs(expires - Date.now() - 30 * MIN)).toBeLessThan(5_000);
});
