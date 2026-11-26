// FR-ACC-06 the administrator manages staff accounts: TC-ACC-06-01 to -03, plus the safety rules.
// Runs against the local bbtms_test database (never the shared one).
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const mailer = require('../../../lib/mailer');
const { Events, on } = require('../../../lib/eventBus');

const app = createApp();
const DOMAIN = '@m01staff.test';
const PW = 'Admin#2027';

const events = [];
for (const name of [Events.STAFF_CREATED, Events.STAFF_UPDATED, Events.STAFF_DEACTIVATED]) {
  on(name, (payload) => events.push({ name, payload }));
}

async function cleanup() {
  await prisma.authToken.deleteMany({ where: { staff: { email: { endsWith: DOMAIN } } } });
  await prisma.staffUser.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}

const uniqueEmail = (name) => `${name}${Math.random().toString(36).slice(2, 8)}${DOMAIN}`;

async function staffMember(role, over = {}) {
  return prisma.staffUser.create({
    data: { fullName: `Test ${role}`, email: uniqueEmail(role.toLowerCase()), role, passwordHash: await bcrypt.hash(PW, 4), ...over },
  });
}

async function loggedIn(account, password = PW) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email: account.email, password }).expect(200);
  return agent;
}

const tokenFromLastEmailTo = (email) => {
  const mail = [...mailer.sent].reverse().find((m) => m.to === email);
  return decodeURIComponent(mail.text.match(/token=([^\s&]+)/)[1]);
};

// The tests need to control who the "last administrator" is, so other active admins in the test
// database (for example the seed's Fadi) are parked as DEACTIVATED and restored afterwards.
let parkedAdmins = [];
let admin;

beforeAll(async () => {
  await cleanup();
  const others = await prisma.staffUser.findMany({ where: { role: 'ADMINISTRATOR', status: 'ACTIVE' }, select: { id: true } });
  parkedAdmins = others.map((a) => a.id);
  await prisma.staffUser.updateMany({ where: { id: { in: parkedAdmins } }, data: { status: 'DEACTIVATED' } });
  admin = await staffMember('ADMINISTRATOR', { fullName: 'Fadi Test' });
});
afterEach(() => clock.reset());
afterAll(async () => {
  await cleanup();
  await prisma.staffUser.updateMany({ where: { id: { in: parkedAdmins } }, data: { status: 'ACTIVE' } });
  await prisma.$disconnect();
});

describe('FR-ACC-06 staff accounts', () => {
  test('TC-ACC-06-01 the admin creates agent Maya; she sets her password and reaches the agent area', async () => {
    const a = await loggedIn(admin);
    const email = uniqueEmail('maya');
    const res = await a.post('/api/v1/staff').send({ fullName: 'Maya Fakhoury', email, role: 'AGENT' });
    expect(res.status).toBe(201);
    expect(res.body.staff).toMatchObject({ fullName: 'Maya Fakhoury', email, role: 'AGENT', status: 'ACTIVE', hasPassword: false });
    expect(res.body.staff.passwordHash).toBeUndefined();

    const mail = [...mailer.sent].reverse().find((m) => m.to === email);
    expect(mail.subject).toMatch(/staff account/);
    expect(mail.text).toContain('/reset-password?welcome=1&token=');

    // Before setting a password she cannot log in.
    await request(app).post('/api/v1/auth/login').send({ email, password: 'Fakhoury#27' }).expect(401);

    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token: tokenFromLastEmailTo(email), newPassword: 'Fakhoury#27' })
      .expect(200);
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'Fakhoury#27' });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('AGENT');

    expect(events.some((e) => e.name === Events.STAFF_CREATED && e.payload.staffId === res.body.staff.id)).toBe(true);
  });

  test('the invitation link expires after 24 hours', async () => {
    const a = await loggedIn(admin);
    const email = uniqueEmail('late');
    await a.post('/api/v1/staff').send({ fullName: 'Late Starter', email, role: 'AGENT' }).expect(201);
    clock.setNow(new Date(Date.now() + 25 * 3_600_000).toISOString());
    const res = await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token: tokenFromLastEmailTo(email), newPassword: 'Starter2027' });
    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/Ask your administrator/);
  });

  test('the admin can send the invitation again until a password is set', async () => {
    const a = await loggedIn(admin);
    const email = uniqueEmail('again');
    const created = await a.post('/api/v1/staff').send({ fullName: 'Second Try', email, role: 'AGENT' }).expect(201);
    const id = created.body.staff.id;
    await a.post(`/api/v1/staff/${id}/invitation`).expect(200);
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token: tokenFromLastEmailTo(email), newPassword: 'Second2027' })
      .expect(200);
    await a.post(`/api/v1/staff/${id}/invitation`).expect(409);
  });

  test('TC-ACC-06-02 a role change applies on the next request and is announced for the audit log', async () => {
    const maya = await staffMember('AGENT', { fullName: 'Maya Role' });
    const m = await loggedIn(maya);
    await m.get('/api/v1/staff').expect(403);

    const a = await loggedIn(admin);
    const res = await a.patch(`/api/v1/staff/${maya.id}`).send({ role: 'ADMINISTRATOR' });
    expect(res.status).toBe(200);
    expect(res.body.staff.role).toBe('ADMINISTRATOR');

    // Same session, next click: the new role is already in force.
    await m.get('/api/v1/staff').expect(200);
    const me = await m.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.role).toBe('ADMINISTRATOR');

    const ev = events.find((e) => e.name === Events.STAFF_UPDATED && e.payload.staffId === maya.id);
    expect(ev.payload.changed.role).toEqual({ from: 'AGENT', to: 'ADMINISTRATOR' });
    expect(ev.payload.actor.id).toBe(admin.id);

    // Put things back so Maya is not counted as an extra administrator later.
    await a.patch(`/api/v1/staff/${maya.id}`).send({ role: 'AGENT' }).expect(200);
  });

  test('TC-ACC-06-03 deactivating a logged-in user sends her next click to login, and login is refused', async () => {
    const maya = await staffMember('AGENT', { fullName: 'Maya Leaves' });
    const m = await loggedIn(maya);
    await m.get('/api/v1/auth/me').expect(200);

    const a = await loggedIn(admin);
    const res = await a.post(`/api/v1/staff/${maya.id}/deactivate`);
    expect(res.status).toBe(200);
    expect(res.body.staff.status).toBe('DEACTIVATED');

    const next = await m.get('/api/v1/auth/me');
    expect(next.status).toBe(401);
    expect(next.body.details.code).toBe('SESSION_ENDED');

    const again = await request(app).post('/api/v1/auth/login').send({ email: maya.email, password: PW });
    expect(again.status).toBe(403);
    expect(again.body.details.code).toBe('DEACTIVATED');
    expect(events.some((e) => e.name === Events.STAFF_DEACTIVATED && e.payload.staffId === maya.id)).toBe(true);
  });

  test('the administrator cannot deactivate themselves', async () => {
    const a = await loggedIn(admin);
    const res = await a.post(`/api/v1/staff/${admin.id}/deactivate`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/your own account/);
  });

  test('the last active administrator cannot be demoted', async () => {
    const a = await loggedIn(admin);
    const res = await a.patch(`/api/v1/staff/${admin.id}`).send({ role: 'AGENT' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/last active administrator/);
  });

  test('with a second administrator, the first can be demoted (and deactivated by the other)', async () => {
    const second = await staffMember('ADMINISTRATOR', { fullName: 'Second Admin' });
    const s = await loggedIn(second);
    const extra = await staffMember('ADMINISTRATOR', { fullName: 'Extra Admin' });
    await s.patch(`/api/v1/staff/${extra.id}`).send({ role: 'AGENT' }).expect(200);
    await s.post(`/api/v1/staff/${extra.id}/deactivate`).expect(200);
    await s.post(`/api/v1/staff/${second.id}/deactivate`).expect(409); // still not yourself
    await prisma.staffUser.update({ where: { id: second.id }, data: { status: 'DEACTIVATED' } });
  });

  test('the list shows staff without password hashes', async () => {
    const a = await loggedIn(admin);
    const res = await a.get('/api/v1/staff').expect(200);
    const me = res.body.staff.find((s) => s.id === admin.id);
    expect(me).toMatchObject({ role: 'ADMINISTRATOR', status: 'ACTIVE', hasPassword: true });
    expect(res.body.staff.every((s) => s.passwordHash === undefined)).toBe(true);
  });

  test('an email already used by a customer or staff member is refused', async () => {
    const a = await loggedIn(admin);
    const res = await a.post('/api/v1/staff').send({ fullName: 'Copy Cat', email: admin.email, role: 'AGENT' });
    expect(res.status).toBe(409);
  });

  test('a customer role cannot be given to staff, and bad input is explained', async () => {
    const a = await loggedIn(admin);
    const res = await a.post('/api/v1/staff').send({ fullName: 'X', email: 'not-an-email', role: 'CUSTOMER' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details).sort()).toEqual(['email', 'fullName', 'role']);
  });

  test('agents and customers cannot manage staff; visitors must log in', async () => {
    const agent = await loggedIn(await staffMember('AGENT'));
    await agent.get('/api/v1/staff').expect(403);
    await agent.post('/api/v1/staff').send({ fullName: 'Sneaky', email: uniqueEmail('x'), role: 'ADMINISTRATOR' }).expect(403);
    await request(app).get('/api/v1/staff').expect(401);
  });

  test('an unknown staff id gives 404', async () => {
    const a = await loggedIn(admin);
    await a.patch('/api/v1/staff/999999').send({ fullName: 'Nobody Here' }).expect(404);
  });
});
