// Branches: the super admin creates, renames, closes and reopens branches; a branch administrator sees only
// their own branch. Also checks that a super admin passes every administrator route, and branchScope().
// Runs against the local bbtms_test database (never the shared one).
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const accounts = require('../service');
const { Events, on } = require('../../../lib/eventBus');

const app = createApp();
const DOMAIN = '@m01branch.test';
const TAG = '(m01branch)';
const PW = 'Admin#2027';

const events = [];
for (const name of [Events.BRANCH_CREATED, Events.BRANCH_UPDATED, Events.BRANCH_DEACTIVATED, Events.BRANCH_REACTIVATED]) {
  on(name, (payload) => events.push({ name, payload }));
}

async function cleanup() {
  await prisma.staffUser.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: { name: { endsWith: TAG } } });
}

const uniqueEmail = (name) => `${name}${Math.random().toString(36).slice(2, 8)}${DOMAIN}`;
const staffMember = async (role, over = {}) =>
  prisma.staffUser.create({
    data: { fullName: `Test ${role}`, email: uniqueEmail(role.toLowerCase()), role, passwordHash: await bcrypt.hash(PW, 4), ...over },
  });
async function loggedIn(account) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ email: account.email, password: PW }).expect(200);
  return agent;
}

let boss;
let home;
let homeAdmin;

beforeAll(async () => {
  await cleanup();
  boss = await staffMember('SUPER_ADMIN');
  home = await prisma.branch.create({ data: { name: `Home ${TAG}`, city: 'Beirut' } });
  homeAdmin = await staffMember('ADMINISTRATOR', { branchId: home.id });
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('branches', () => {
  test('the super admin creates a branch; a second one with the same name is refused', async () => {
    const a = await loggedIn(boss);
    const res = await a.post('/api/v1/branches').send({ name: `  Jounieh ${TAG} `, city: 'Jounieh' });
    expect(res.status).toBe(201);
    expect(res.body.branch).toMatchObject({ name: `Jounieh ${TAG}`, city: 'Jounieh', active: true, activeStaff: 0 });
    expect(res.body.message).toMatch(/Add its administrator/);
    expect(events.some((e) => e.name === Events.BRANCH_CREATED && e.payload.branchId === res.body.branch.id)).toBe(true);

    const dup = await a.post('/api/v1/branches').send({ name: `Jounieh ${TAG}`, city: 'Elsewhere' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/already exists/);
  });

  test('bad input is explained field by field', async () => {
    const a = await loggedIn(boss);
    const res = await a.post('/api/v1/branches').send({ name: 'X', city: '' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details).sort()).toEqual(['city', 'name']);
  });

  test('the super admin renames a branch, and the change is announced for the audit log', async () => {
    const a = await loggedIn(boss);
    const b = await prisma.branch.create({ data: { name: `Old name ${TAG}`, city: 'Zahle' } });
    const res = await a.patch(`/api/v1/branches/${b.id}`).send({ name: `New name ${TAG}` }).expect(200);
    expect(res.body.branch.name).toBe(`New name ${TAG}`);
    const ev = events.find((e) => e.name === Events.BRANCH_UPDATED && e.payload.branchId === b.id);
    expect(ev.payload.changed.name).toEqual({ from: `Old name ${TAG}`, to: `New name ${TAG}` });
    await a.patch('/api/v1/branches/999999').send({ city: 'Nowhere' }).expect(404);
  });

  test('a branch with active staff cannot close; once they leave it can, and it can reopen', async () => {
    const a = await loggedIn(boss);
    const b = await prisma.branch.create({ data: { name: `Closing ${TAG}`, city: 'Saida' } });
    const agent = await staffMember('AGENT', { branchId: b.id });

    const refused = await a.post(`/api/v1/branches/${b.id}/deactivate`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/1 active person still works at Closing/);

    await a.post(`/api/v1/staff/${agent.id}/deactivate`).expect(200);
    const closed = await a.post(`/api/v1/branches/${b.id}/deactivate`).expect(200);
    expect(closed.body.branch.active).toBe(false);
    await a.post(`/api/v1/branches/${b.id}/deactivate`).expect(409);

    const reopened = await a.post(`/api/v1/branches/${b.id}/reactivate`).expect(200);
    expect(reopened.body.branch.active).toBe(true);
    await a.post(`/api/v1/branches/${b.id}/reactivate`).expect(409);
  });

  test('the list counts the active staff of each branch', async () => {
    const a = await loggedIn(boss);
    const res = await a.get('/api/v1/branches').expect(200);
    const mine = res.body.branches.find((b) => b.id === home.id);
    expect(mine.activeStaff).toBe(1);
  });

  test('a branch administrator sees only their own branch and cannot change branches', async () => {
    await prisma.branch.create({ data: { name: `Not yours ${TAG}`, city: 'Tyre' } });
    const a = await loggedIn(homeAdmin);
    const res = await a.get('/api/v1/branches').expect(200);
    expect(res.body.branches.map((b) => b.id)).toEqual([home.id]);
    await a.post('/api/v1/branches').send({ name: `Mine ${TAG}`, city: 'Tyre' }).expect(403);
    await a.patch(`/api/v1/branches/${home.id}`).send({ city: 'Elsewhere' }).expect(403);
    await a.post(`/api/v1/branches/${home.id}/deactivate`).expect(403);
  });

  test('agents and visitors cannot see branches', async () => {
    const agent = await loggedIn(await staffMember('AGENT', { branchId: home.id }));
    await agent.get('/api/v1/branches').expect(403);
    await request(app).get('/api/v1/branches').expect(401);
  });
});

describe('super admin access', () => {
  test('a super admin passes every administrator route', async () => {
    const a = await loggedIn(boss);
    await a.get('/api/v1/admin/maintenance').expect(200);
    const me = await a.get('/api/v1/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ role: 'SUPER_ADMIN', branchId: null, branchName: null });
  });

  test('branchScope: null (all branches) for a super admin, the own branch for everyone else', () => {
    expect(accounts.branchScope({ role: 'SUPER_ADMIN', branchId: null })).toBeNull();
    expect(accounts.branchScope({ role: 'ADMINISTRATOR', branchId: 7 })).toBe(7);
    expect(accounts.branchScope({ role: 'AGENT', branchId: 3 })).toBe(3);
    expect(() => accounts.branchScope({ role: 'AGENT', branchId: null })).toThrow(/not linked to a branch/);
  });
});
