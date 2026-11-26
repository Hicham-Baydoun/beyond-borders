// FR-ACC-05 forgotten password reset: SRS test cases TC-ACC-05-01 to -03, plus the safety rules.
// Runs against the local bbtms_test database (never the shared one).
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const mailer = require('../../../lib/mailer');

const app = createApp();
const DOMAIN = '@m01reset.test';
const OLD_PW = 'Travel2027';
const NEW_PW = 'Newpass2028';

async function cleanup() {
  await prisma.authToken.deleteMany({
    where: { OR: [{ customer: { email: { endsWith: DOMAIN } } }, { staff: { email: { endsWith: DOMAIN } } }] },
  });
  await prisma.customer.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.staffUser.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}

const uniqueEmail = (name) => `${name}${Math.random().toString(36).slice(2, 8)}${DOMAIN}`;

async function customer(over = {}) {
  return prisma.customer.create({
    data: {
      fullName: 'Reset Customer', email: uniqueEmail('cust'), phone: '+961 1', phoneDigits: '9611',
      status: 'ACTIVE', passwordHash: await bcrypt.hash(OLD_PW, 4), ...over,
    },
  });
}

const login = (email, password, agent = request(app)) => agent.post('/api/v1/auth/login').send({ email, password });
const forgot = (email) => request(app).post('/api/v1/auth/password/forgot').send({ email });
const reset = (token, newPassword = NEW_PW) => request(app).post('/api/v1/auth/password/reset').send({ token, newPassword });

// The last email sent to this address, and the token inside its link.
function lastLinkTo(email) {
  const mail = [...mailer.sent].reverse().find((m) => m.to === email);
  if (!mail) return null;
  return { mail, token: decodeURIComponent(mail.text.match(/token=([^\s&]+)/)[1]) };
}

beforeAll(cleanup);
afterEach(() => clock.reset());
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('FR-ACC-05 forgotten password', () => {
  test('TC-ACC-05-01 the full flow works: old password refused, new one accepted', async () => {
    const c = await customer();
    const res = await forgot(c.email);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If this email is registered/);

    const { mail, token } = lastLinkTo(c.email);
    expect(mail.subject).toMatch(/Reset your Beyond Borders password/);
    expect(mail.text).toContain('/reset-password?token=');

    await reset(token).expect(200);
    await login(c.email, OLD_PW).expect(401);
    await login(c.email, NEW_PW).expect(200);
  });

  test('TC-ACC-05-02 at sent time + 31 minutes the link has expired and the password is unchanged', async () => {
    const c = await customer();
    await forgot(c.email).expect(200);
    const { token } = lastLinkTo(c.email);

    clock.setNow(new Date(Date.now() + 31 * 60_000).toISOString());
    const res = await reset(token);
    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/expired/);

    clock.reset();
    await login(c.email, OLD_PW).expect(200);
  });

  test('the link still works at 29 minutes', async () => {
    const c = await customer();
    await forgot(c.email).expect(200);
    const { token } = lastLinkTo(c.email);
    clock.setNow(new Date(Date.now() + 29 * 60_000).toISOString());
    await reset(token).expect(200);
  });

  test('TC-ACC-05-03 a second use gives "already used"', async () => {
    const c = await customer();
    await forgot(c.email).expect(200);
    const { token } = lastLinkTo(c.email);
    await reset(token).expect(200);
    const again = await reset(token, 'Another2029');
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already been used/);
    await login(c.email, NEW_PW).expect(200);
  });

  test('an unknown email gets the same answer and no email (no account enumeration)', async () => {
    const before = mailer.sent.length;
    const res = await forgot(uniqueEmail('nobody'));
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If this email is registered/);
    expect(mailer.sent.length).toBe(before);
  });

  test('deactivated and unconfirmed accounts get no link', async () => {
    const before = mailer.sent.length;
    const off = await customer({ status: 'DEACTIVATED' });
    const unconfirmed = await customer({ status: 'UNCONFIRMED' });
    await forgot(off.email).expect(200);
    await forgot(unconfirmed.email).expect(200);
    expect(mailer.sent.length).toBe(before);
  });

  test('the new password must follow the FR-ACC-01 rules', async () => {
    const c = await customer();
    await forgot(c.email).expect(200);
    const { token } = lastLinkTo(c.email);
    const res = await reset(token, 'short1');
    expect(res.status).toBe(400);
    expect(res.body.details.newPassword).toBeDefined();
    await reset(token).expect(200); // the token was not spent by the invalid attempt
  });

  test('a made-up token is rejected', async () => {
    const res = await reset('this-token-was-never-issued-by-us');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not valid/);
  });

  test('a confirmation-email token cannot reset a password', async () => {
    const email = uniqueEmail('reg');
    await request(app)
      .post('/api/v1/auth/register')
      .send({ fullName: 'New Person', email, phone: '+961 70 123 456', password: OLD_PW })
      .expect(201);
    const { token } = lastLinkTo(email);
    await reset(token).expect(400);
  });

  test('only the newest link works: a reset spends older unused links', async () => {
    const c = await customer();
    await forgot(c.email).expect(200);
    const first = lastLinkTo(c.email).token;
    await forgot(c.email).expect(200);
    const second = lastLinkTo(c.email).token;
    await reset(second).expect(200);
    await reset(first, 'Another2029').expect(409);
  });

  test('a reset ends every existing session of that user (other devices are signed out)', async () => {
    const c = await customer();
    const laptop = request.agent(app);
    await login(c.email, OLD_PW, laptop).expect(200);
    await laptop.get('/api/v1/auth/me').expect(200);

    await forgot(c.email).expect(200);
    clock.setNow(new Date(Date.now() + 60_000).toISOString()); // the reset happens a minute later
    await reset(lastLinkTo(c.email).token).expect(200);

    const res = await laptop.get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.details.code).toBe('SESSION_ENDED');

    // A login after the reset is a new session and works.
    const phone = request.agent(app);
    await login(c.email, NEW_PW, phone).expect(200);
    await phone.get('/api/v1/auth/me').expect(200);
  });

  test('a reset also clears a login lockout', async () => {
    const c = await customer({ failedLoginCount: 5, lockedUntil: new Date(Date.now() + 10 * 60_000) });
    await forgot(c.email).expect(200);
    await reset(lastLinkTo(c.email).token).expect(200);
    await login(c.email, NEW_PW).expect(200);
  });

  test('staff can reset their password too', async () => {
    const staff = await prisma.staffUser.create({
      data: { fullName: 'Reset Agent', email: uniqueEmail('agent'), role: 'AGENT', passwordHash: await bcrypt.hash(OLD_PW, 4) },
    });
    await forgot(staff.email).expect(200);
    await reset(lastLinkTo(staff.email).token).expect(200);
    const res = await login(staff.email, NEW_PW).expect(200);
    expect(res.body.user.role).toBe('AGENT');
  });
});
