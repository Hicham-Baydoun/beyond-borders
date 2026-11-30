// FR-CUS-01 agents create and edit customer records; FR-CUS-02 search by name, email or phone.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const mailer = require('../../../lib/mailer');
const { Events, on } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m07cust');

const events = [];
for (const name of [Events.CUSTOMER_CREATED, Events.CUSTOMER_CHANGED]) on(name, (p) => events.push({ name, ...p }));

let nour;
let asNour;
let rana;
beforeAll(async () => {
  await f.cleanup();
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh' });
  asNour = await f.loggedIn(app, nour);
  rana = await f.customer({ fullName: 'Rana Khoury', email: `rana.khoury${f.domain}`, phone: '+961 70 123 456', phoneDigits: '96170123456' });
  await f.customer({ fullName: 'Karim Haddad', email: `karim.haddad${f.domain}`, phone: '+961 3 555 010', phoneDigits: '9613555010' });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-CUS-01 create and edit customers', () => {
  test('TC-CUS-01-01: Nour creates Georges Nassar; he gets a set-password email, can set it and log in', async () => {
    const email = `georges.nassar${f.domain}`;
    const res = await asNour.post('/api/v1/customers').send({ fullName: 'Georges Nassar', email, phone: '+961 71 222 333' }).expect(201);
    expect(res.body).toMatchObject({ emailSent: true, customer: { fullName: 'Georges Nassar', email, status: 'ACTIVE', hasPassword: false, createdBy: 'Nour Saleh' } });
    expect(res.body.customer.passwordHash).toBeUndefined();
    expect(events.find((e) => e.name === Events.CUSTOMER_CREATED && e.customerId === res.body.customer.id).actor).toMatchObject({ id: nour.id });

    const mail = [...mailer.sent].reverse().find((m) => m.to === email);
    expect(mail.subject).toBe('Your Beyond Borders account');
    expect(mail.text).toMatch(/expires in 72 hours/);
    const token = decodeURIComponent(mail.text.match(/token=([^\s&]+)/)[1]);
    await request(app).post('/api/v1/auth/password/reset').send({ token, newPassword: 'Nassar2027' }).expect(200);
    await request(app).post('/api/v1/auth/login').send({ email, password: 'Nassar2027' }).expect(200);
  });

  test('TC-CUS-01-02: an email that is already used gives 409 with a link to that customer; still one Rana', async () => {
    const res = await asNour.post('/api/v1/customers').send({ fullName: 'Rana K', email: rana.email.toUpperCase(), phone: '+961 70 999 999' }).expect(409);
    expect(res.body.error).toBe('A customer with this email already exists.');
    expect(res.body.details.customerId).toBe(rana.id);
    expect(await prisma.customer.count({ where: { email: rana.email } })).toBe(1);
    // A staff member's email can't become a customer either.
    expect((await asNour.post('/api/v1/customers').send({ fullName: 'Nour As Customer', email: nour.email, phone: '+961 70 111 111' }).expect(409)).body.error).toMatch(/staff account/);
  });

  test('TC-CUS-01-03: a phone change is saved and logged; a bad email is refused', async () => {
    const res = await asNour.patch(`/api/v1/customers/${rana.id}`).send({ phone: '+961 70 765 432' }).expect(200);
    expect(res.body.customer.phone).toBe('+961 70 765 432');
    expect((await prisma.customer.findUnique({ where: { id: rana.id } })).phoneDigits).toBe('96170765432');
    expect(events.find((e) => e.name === Events.CUSTOMER_CHANGED && e.customerId === rana.id).changes).toEqual({ phone: { from: '+961 70 123 456', to: '+961 70 765 432' } });
    const bad = await asNour.patch(`/api/v1/customers/${rana.id}`).send({ email: 'georges.nassar@example' }).expect(400);
    expect(bad.body.details.email[0]).toMatch(/Enter a valid email address/);
    await asNour.patch(`/api/v1/customers/${rana.id}`).send({ phone: '+961 70 123 456' }).expect(200); // back for the search tests
  });

  test('a customer gets 403 on every customer route; an unknown id is 404', async () => {
    const asRana = await f.loggedIn(app, rana);
    await asRana.get('/api/v1/customers').expect(403);
    await asRana.post('/api/v1/customers').send({ fullName: 'X Y', email: `x${f.domain}`, phone: '+961 70 000 000' }).expect(403);
    await asNour.get('/api/v1/customers/99999999').expect(404);
  });
});

describe('FR-CUS-02 search customers', () => {
  const names = async (search) => (await asNour.get(`/api/v1/customers?search=${encodeURIComponent(search)}`).expect(200)).body.customers.map((c) => c.fullName);

  test('TC-CUS-02-01: "khou" finds Rana Khoury; "Karim" finds Karim Haddad', async () => {
    expect(await names('khou')).toContain('Rana Khoury');
    expect(await names('Karim')).toContain('Karim Haddad');
  });

  test('TC-CUS-02-02: an email finds its customer; "+961 70 123 456" and "70123456" both find Rana', async () => {
    expect(await names(`karim.haddad${f.domain}`)).toEqual(['Karim Haddad']);
    expect(await names('+961 70 123 456')).toContain('Rana Khoury');
    expect(await names('70123456')).toContain('Rana Khoury');
  });

  test('TC-CUS-02-03: "Zakhour" gives "No customer found."', async () => {
    const res = await asNour.get('/api/v1/customers?search=Zakhour').expect(200);
    expect(res.body).toEqual({ customers: [], message: 'No customer found.' });
  });

  test('each result has its number of bookings', async () => {
    const t = await f.trip();
    await f.booking({ departure: t.departure, customerId: rana.id });
    const res = await asNour.get('/api/v1/customers?search=khou').expect(200);
    expect(res.body.customers.find((c) => c.id === rana.id).bookings).toBe(1);
    expect((await asNour.get(`/api/v1/customers/${rana.id}`).expect(200)).body.customer).toMatchObject({ id: rana.id, bookings: 1 });
  });
});
