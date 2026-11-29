// FR-ACC-06 staff accounts: TC-ACC-06-01 to -03, the safety rules, and branch limits.
// A super admin (head office) manages everyone; a branch administrator manages only their own agents.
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

const BRANCH_TAG = '(m01staff)';

async function cleanup() {
  await prisma.authToken.deleteMany({ where: { staff: { email: { endsWith: DOMAIN } } } });
  await prisma.staffUser.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: { name: { endsWith: BRANCH_TAG } } });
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

// The tests need to control who the "last super admin" is, so other active super admins in the test
// database (for example the seed's Fadi) are parked as DEACTIVATED and restored afterwards.
let parked = [];
let boss; // super admin
let branchA;
let branchB;
let adminA; // branch administrator of A

beforeAll(async () => {
  await cleanup();
  const others = await prisma.staffUser.findMany({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' }, select: { id: true } });
  parked = others.map((a) => a.id);
  await prisma.staffUser.updateMany({ where: { id: { in: parked } }, data: { status: 'DEACTIVATED' } });
  branchA = await prisma.branch.create({ data: { name: `Hamra ${BRANCH_TAG}`, city: 'Beirut' } });
  branchB = await prisma.branch.create({ data: { name: `Tripoli ${BRANCH_TAG}`, city: 'Tripoli' } });
  boss = await staffMember('SUPER_ADMIN', { fullName: 'Fadi Test' });
  adminA = await staffMember('ADMINISTRATOR', { fullName: 'Layla Test', branchId: branchA.id });
});
afterEach(() => clock.reset());
afterAll(async () => {
  await cleanup();
  await prisma.staffUser.updateMany({ where: { id: { in: parked } }, data: { status: 'ACTIVE' } });
  await prisma.$disconnect();
});

describe('FR-ACC-06 staff accounts', () => {
  test('TC-ACC-06-01 the super admin creates agent Maya in a branch; she sets her password and reaches the agent area', async () => {
    const a = await loggedIn(boss);
    const email = uniqueEmail('maya');
    const res = await a.post('/api/v1/staff').send({ fullName: 'Maya Fakhoury', email, role: 'AGENT', branchId: branchA.id });
    expect(res.status).toBe(201);
    expect(res.body.staff).toMatchObject({
      fullName: 'Maya Fakhoury',
      email,
      role: 'AGENT',
      status: 'ACTIVE',
      hasPassword: false,
      branch: { id: branchA.id, name: branchA.name },
    });
    expect(res.body.staff.passwordHash).toBeUndefined();

    const mail = [...mailer.sent].reverse().find((m) => m.to === email);
    expect(mail.subject).toMatch(/staff account/);
    expect(mail.text).toContain(`travel agent at ${branchA.name}`);
    expect(mail.text).toContain('/reset-password?welcome=1&token=');

    // Before setting a password she cannot log in.
    await request(app).post('/api/v1/auth/login').send({ email, password: 'Fakhoury#27' }).expect(401);

    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token: tokenFromLastEmailTo(email), newPassword: 'Fakhoury#27' })
      .expect(200);
    const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'Fakhoury#27' });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ role: 'AGENT', branchId: branchA.id, branchName: branchA.name });

    expect(events.some((e) => e.name === Events.STAFF_CREATED && e.payload.staffId === res.body.staff.id)).toBe(true);
  });

  test('the invitation link expires after 24 hours', async () => {
    const a = await loggedIn(boss);
    const email = uniqueEmail('late');
    await a.post('/api/v1/staff').send({ fullName: 'Late Starter', email, role: 'AGENT', branchId: branchA.id }).expect(201);
    clock.setNow(new Date(Date.now() + 25 * 3_600_000).toISOString());
    const res = await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token: tokenFromLastEmailTo(email), newPassword: 'Starter2027' });
    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/Ask your administrator/);
  });

  test('the invitation can be sent again until a password is set', async () => {
    const a = await loggedIn(adminA);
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
    const maya = await staffMember('AGENT', { fullName: 'Maya Role', branchId: branchA.id });
    const m = await loggedIn(maya);
    await m.get('/api/v1/staff').expect(403);

    const a = await loggedIn(boss);
    const res = await a.patch(`/api/v1/staff/${maya.id}`).send({ role: 'ADMINISTRATOR' });
    expect(res.status).toBe(200);
    expect(res.body.staff).toMatchObject({ role: 'ADMINISTRATOR', branchId: branchA.id });

    // Same session, next click: the new role is already in force.
    await m.get('/api/v1/staff').expect(200);
    const me = await m.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.role).toBe('ADMINISTRATOR');

    const ev = events.find((e) => e.name === Events.STAFF_UPDATED && e.payload.staffId === maya.id);
    expect(ev.payload.changed.role).toEqual({ from: 'AGENT', to: 'ADMINISTRATOR' });
    expect(ev.payload.actor.id).toBe(boss.id);
  });

  test('TC-ACC-06-03 deactivating a logged-in user sends her next click to login, and login is refused', async () => {
    const maya = await staffMember('AGENT', { fullName: 'Maya Leaves', branchId: branchA.id });
    const m = await loggedIn(maya);
    await m.get('/api/v1/auth/me').expect(200);

    const a = await loggedIn(adminA); // her own branch administrator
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

  test('nobody can deactivate themselves', async () => {
    const a = await loggedIn(boss);
    const res = await a.post(`/api/v1/staff/${boss.id}/deactivate`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/your own account/);
  });

  test('the last active super admin cannot be demoted', async () => {
    const a = await loggedIn(boss);
    const res = await a.patch(`/api/v1/staff/${boss.id}`).send({ role: 'ADMINISTRATOR', branchId: branchA.id });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/last active super admin/);
  });

  test('with a second super admin, one can be demoted into a branch and later deactivated', async () => {
    const second = await staffMember('SUPER_ADMIN', { fullName: 'Second Boss' });
    const s = await loggedIn(second);
    const extra = await staffMember('SUPER_ADMIN', { fullName: 'Extra Boss' });
    const res = await s.patch(`/api/v1/staff/${extra.id}`).send({ role: 'ADMINISTRATOR', branchId: branchB.id }).expect(200);
    expect(res.body.staff).toMatchObject({ role: 'ADMINISTRATOR', branchId: branchB.id });
    await s.post(`/api/v1/staff/${extra.id}/deactivate`).expect(200);
    await prisma.staffUser.update({ where: { id: second.id }, data: { status: 'DEACTIVATED' } });
  });

  test('the super admin must pick a branch for agents and administrators; super admins never get one', async () => {
    const a = await loggedIn(boss);
    const noBranch = await a.post('/api/v1/staff').send({ fullName: 'No Branch', email: uniqueEmail('nb'), role: 'AGENT' });
    expect(noBranch.status).toBe(400);
    expect(noBranch.body.details.branchId[0]).toMatch(/Choose the branch/);

    const sup = await a
      .post('/api/v1/staff')
      .send({ fullName: 'New Boss', email: uniqueEmail('boss'), role: 'SUPER_ADMIN', branchId: branchA.id })
      .expect(201);
    expect(sup.body.staff.branchId).toBeNull();

    // Promoting someone to super admin takes them out of their branch.
    const agent = await staffMember('AGENT', { branchId: branchB.id });
    const promoted = await a.patch(`/api/v1/staff/${agent.id}`).send({ role: 'SUPER_ADMIN' }).expect(200);
    expect(promoted.body.staff.branchId).toBeNull();
  });

  test('the super admin moves an agent to another branch; a closed branch is refused', async () => {
    const a = await loggedIn(boss);
    const agent = await staffMember('AGENT', { branchId: branchA.id });
    const moved = await a.patch(`/api/v1/staff/${agent.id}`).send({ branchId: branchB.id }).expect(200);
    expect(moved.body.staff.branch.name).toBe(branchB.name);

    const closed = await prisma.branch.create({ data: { name: `Closed ${BRANCH_TAG}`, city: 'Byblos', active: false } });
    const refused = await a.patch(`/api/v1/staff/${agent.id}`).send({ branchId: closed.id });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/closed/);
    const create = await a.post('/api/v1/staff').send({ fullName: 'Too Late', email: uniqueEmail('late'), role: 'AGENT', branchId: closed.id });
    expect(create.status).toBe(409);
  });

  test('the super admin sees every branch and can filter the list by branch', async () => {
    const a = await loggedIn(boss);
    const b = await staffMember('AGENT', { fullName: 'Tripoli Agent', branchId: branchB.id });
    const all = await a.get('/api/v1/staff').expect(200);
    expect(all.body.staff.some((s) => s.id === adminA.id)).toBe(true);
    expect(all.body.staff.some((s) => s.id === b.id)).toBe(true);
    const onlyB = await a.get(`/api/v1/staff?branchId=${branchB.id}`).expect(200);
    expect(onlyB.body.staff.length).toBeGreaterThan(0);
    expect(onlyB.body.staff.every((s) => s.branchId === branchB.id)).toBe(true);
  });

  test('the list shows staff without password hashes', async () => {
    const a = await loggedIn(boss);
    const res = await a.get('/api/v1/staff').expect(200);
    const me = res.body.staff.find((s) => s.id === boss.id);
    expect(me).toMatchObject({ role: 'SUPER_ADMIN', status: 'ACTIVE', hasPassword: true, branchId: null });
    expect(res.body.staff.every((s) => s.passwordHash === undefined)).toBe(true);
  });

  test('an email already used by a customer or staff member is refused', async () => {
    const a = await loggedIn(boss);
    const res = await a.post('/api/v1/staff').send({ fullName: 'Copy Cat', email: adminA.email, role: 'AGENT', branchId: branchA.id });
    expect(res.status).toBe(409);
  });

  test('a customer role cannot be given to staff, and bad input is explained', async () => {
    const a = await loggedIn(boss);
    const res = await a.post('/api/v1/staff').send({ fullName: 'X', email: 'not-an-email', role: 'CUSTOMER' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details).sort()).toEqual(['email', 'fullName', 'role']);
  });

  test('agents and customers cannot manage staff; visitors must log in', async () => {
    const agent = await loggedIn(await staffMember('AGENT', { branchId: branchA.id }));
    await agent.get('/api/v1/staff').expect(403);
    await agent.post('/api/v1/staff').send({ fullName: 'Sneaky', email: uniqueEmail('x'), role: 'ADMINISTRATOR' }).expect(403);
    await request(app).get('/api/v1/staff').expect(401);
  });

  test('an unknown staff id gives 404', async () => {
    const a = await loggedIn(boss);
    await a.patch('/api/v1/staff/999999').send({ fullName: 'Nobody Here' }).expect(404);
  });
});

describe('branch administrators manage only the agents of their own branch', () => {
  test('the list shows only their branch', async () => {
    await staffMember('AGENT', { fullName: 'Other Branch', branchId: branchB.id });
    const a = await loggedIn(adminA);
    const res = await a.get('/api/v1/staff').expect(200);
    expect(res.body.staff.length).toBeGreaterThan(0);
    expect(res.body.staff.every((s) => s.branchId === branchA.id)).toBe(true);
    // Asking for another branch changes nothing.
    const sneaky = await a.get(`/api/v1/staff?branchId=${branchB.id}`).expect(200);
    expect(sneaky.body.staff.every((s) => s.branchId === branchA.id)).toBe(true);
  });

  test('new agents always land in their own branch, whatever branch is sent', async () => {
    const a = await loggedIn(adminA);
    const res = await a
      .post('/api/v1/staff')
      .send({ fullName: 'Hamra Agent', email: uniqueEmail('ha'), role: 'AGENT', branchId: branchB.id })
      .expect(201);
    expect(res.body.staff.branchId).toBe(branchA.id);
  });

  test('they cannot create administrators or super admins', async () => {
    const a = await loggedIn(adminA);
    for (const role of ['ADMINISTRATOR', 'SUPER_ADMIN']) {
      const res = await a.post('/api/v1/staff').send({ fullName: 'Too High', email: uniqueEmail('hi'), role });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/travel agents only/);
    }
  });

  test('another branch looks like it does not exist', async () => {
    const other = await staffMember('AGENT', { branchId: branchB.id });
    const a = await loggedIn(adminA);
    await a.patch(`/api/v1/staff/${other.id}`).send({ fullName: 'Renamed' }).expect(404);
    await a.post(`/api/v1/staff/${other.id}/deactivate`).expect(404);
    await a.post(`/api/v1/staff/${other.id}/invitation`).expect(404);
  });

  test('they cannot change another administrator of their branch, or the super admin', async () => {
    const colleague = await staffMember('ADMINISTRATOR', { branchId: branchA.id });
    const a = await loggedIn(adminA);
    await a.patch(`/api/v1/staff/${colleague.id}`).send({ fullName: 'Renamed' }).expect(403);
    await a.post(`/api/v1/staff/${colleague.id}/deactivate`).expect(403);
    await a.patch(`/api/v1/staff/${boss.id}`).send({ fullName: 'Renamed' }).expect(404);
  });

  test('they can rename their agents, but not promote or move them', async () => {
    const agent = await staffMember('AGENT', { branchId: branchA.id });
    const a = await loggedIn(adminA);
    const renamed = await a.patch(`/api/v1/staff/${agent.id}`).send({ fullName: 'Nour Renamed' }).expect(200);
    expect(renamed.body.staff.fullName).toBe('Nour Renamed');

    const promote = await a.patch(`/api/v1/staff/${agent.id}`).send({ role: 'ADMINISTRATOR' });
    expect(promote.status).toBe(403);
    expect(promote.body.error).toMatch(/Only a super admin/);
    await a.patch(`/api/v1/staff/${agent.id}`).send({ branchId: branchB.id }).expect(403);
    // Sending the values they already have is not a change, so it is allowed.
    await a.patch(`/api/v1/staff/${agent.id}`).send({ role: 'AGENT', branchId: branchA.id, fullName: 'Nour Again' }).expect(200);
  });
});

describe('the super admin sets a staff password (passwords are never shown)', () => {
  const setEvents = [];
  on(Events.STAFF_PASSWORD_SET, (p) => setEvents.push(p));

  test('the new password works, the old one stops, open sessions end and the person is emailed', async () => {
    const agent = await staffMember('AGENT', { branchId: branchA.id });
    const session = await loggedIn(agent);
    const a = await loggedIn(boss);
    const res = await a.post(`/api/v1/staff/${agent.id}/password`).send({ newPassword: 'Fresh2027x' }).expect(200);
    expect(res.body.message).toMatch(/logged out everywhere/);
    expect(res.body.staff.passwordHash).toBeUndefined();

    const next = await session.get('/api/v1/auth/me');
    expect(next.status).toBe(401);
    expect(next.body.details.code).toBe('SESSION_ENDED');
    await request(app).post('/api/v1/auth/login').send({ email: agent.email, password: PW }).expect(401);
    await request(app).post('/api/v1/auth/login').send({ email: agent.email, password: 'Fresh2027x' }).expect(200);

    const mail = [...mailer.sent].reverse().find((m) => m.to === agent.email);
    expect(mail.subject).toMatch(/password was changed/);
    expect(mail.text).not.toContain('Fresh2027x');
    const ev = setEvents.find((e) => e.staffId === agent.id);
    expect(ev.actor.id).toBe(boss.id);
    expect(JSON.stringify(ev)).not.toContain('Fresh2027x');
  });

  test('the staff list never contains passwords or hashes', async () => {
    const a = await loggedIn(boss);
    const res = await a.get('/api/v1/staff').expect(200);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  test('branch administrators cannot set passwords; nobody sets their own here; weak passwords are refused', async () => {
    const agent = await staffMember('AGENT', { branchId: branchA.id });
    const admin = await loggedIn(adminA);
    await admin.post(`/api/v1/staff/${agent.id}/password`).send({ newPassword: 'Fresh2027x' }).expect(403);
    const a = await loggedIn(boss);
    const self = await a.post(`/api/v1/staff/${boss.id}/password`).send({ newPassword: 'Fresh2027x' });
    expect(self.status).toBe(409);
    expect(self.body.error).toMatch(/Forgot password/);
    const weak = await a.post(`/api/v1/staff/${agent.id}/password`).send({ newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.details.newPassword[0]).toMatch(/at least 8 characters/);
  });

  test('a deactivated account cannot get a new password', async () => {
    const gone = await staffMember('AGENT', { branchId: branchA.id, status: 'DEACTIVATED' });
    const a = await loggedIn(boss);
    await a.post(`/api/v1/staff/${gone.id}/password`).send({ newPassword: 'Fresh2027x' }).expect(409);
  });
});
