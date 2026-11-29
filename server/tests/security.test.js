// NFR-SEC-01 HTTPS only, NFR-SEC-02 salted password hashes, NFR-SEC-03 encrypted and masked passports.
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const prisma = require('../src/lib/prisma');
const { encrypt, decrypt } = require('../src/lib/crypto');
const { protectPassport, toTravelerDto } = require('../src/lib/passport');
const { redact } = require('../src/lib/redact');
const { httpsOnly } = require('../src/middleware/httpsOnly');
const { createApp } = require('../src/app');

const DOMAIN = '@sec.test';

afterAll(async () => {
  await prisma.customer.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
});

describe('NFR-SEC-02 passwords are stored only as salted bcrypt hashes', () => {
  test('TC-SEC-02-01 two customers with the same password get different 60-character hashes', async () => {
    const app = createApp();
    const emails = [`a${DOMAIN}`, `b${DOMAIN}`];
    await prisma.customer.deleteMany({ where: { email: { in: emails } } });
    for (const email of emails) {
      await request(app)
        .post('/api/v1/auth/register')
        .send({ fullName: 'Same Password', email, phone: '+961 70 123 456', password: 'Travel2027' })
        .expect(201);
    }
    const [a, b] = await Promise.all(emails.map((email) => prisma.customer.findUnique({ where: { email } })));
    for (const row of [a, b]) {
      expect(row.passwordHash).toHaveLength(60);
      expect(row.passwordHash).toMatch(/^\$2[ab]\$12\$/); // bcrypt, cost 12 ($2a$ from bcryptjs 2.x, $2b$ from 3.x)
      expect(row.passwordHash).not.toContain('Travel2027');
      expect(await bcrypt.compare('Travel2027', row.passwordHash)).toBe(true);
    }
    expect(a.passwordHash).not.toBe(b.passwordHash);

    // Grep the whole customer table for the plain password: nothing.
    const leaks = await prisma.$queryRaw`SELECT id FROM customer WHERE CAST(customer.* AS text) LIKE '%Travel2027%'`;
    expect(leaks).toEqual([]);
  });
});

describe('NFR-SEC-03 passport numbers', () => {
  test('encrypt and decrypt round-trip, with a different ciphertext every time', () => {
    const one = encrypt('LR1048372');
    const two = encrypt('LR1048372');
    expect(one).not.toBe(two); // random IV per value
    expect(one).not.toContain('LR1048372');
    expect(decrypt(one)).toBe('LR1048372');
    expect(decrypt(two)).toBe('LR1048372');
  });

  test('a changed ciphertext is refused (GCM authentication)', () => {
    const [iv, tag, data] = encrypt('LR1048372').split('.');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() => decrypt([iv, tag, flipped.toString('base64')].join('.'))).toThrow();
  });

  test('TC-SEC-03-01 the stored values are ciphertext plus the last 3 characters only', () => {
    const stored = protectPassport(' lr 1048372 ');
    expect(stored.passportLast3).toBe('372');
    expect(stored.passportNoEncrypted).not.toMatch(/LR1048372|1048372/i);
    expect(decrypt(stored.passportNoEncrypted)).toBe('LR1048372');
  });

  const traveler = {
    id: 7,
    fullName: 'Rana Khoury',
    dateOfBirth: new Date('1994-03-02'),
    passportExpiry: new Date('2031-01-01'),
    ...protectPassport('LR1048372'),
  };

  test('TC-SEC-03-02 the customer gets **372, staff get the full number', () => {
    const forRana = toTravelerDto(traveler, 'CUSTOMER');
    expect(forRana.passportNo).toBe('**372');
    expect(forRana.passportMasked).toBe(true);
    expect(toTravelerDto(traveler, 'AGENT').passportNo).toBe('LR1048372');
    expect(toTravelerDto(traveler, 'ADMINISTRATOR').passportNo).toBe('LR1048372');
    expect(toTravelerDto(traveler, 'SUPER_ADMIN').passportNo).toBe('LR1048372');
    expect(toTravelerDto(traveler, undefined).passportNo).toBe('**372'); // unknown viewer = least access
  });

  test('the encrypted value never appears in any API output', () => {
    for (const role of ['CUSTOMER', 'AGENT', 'ADMINISTRATOR']) {
      const json = JSON.stringify(toTravelerDto(traveler, role));
      expect(json).not.toContain(traveler.passportNoEncrypted);
      expect(json).not.toContain('passportNoEncrypted');
      expect(json).not.toContain('passportLast3');
    }
  });

  test('the raw API response for a customer holds only the mask', async () => {
    const app = express();
    app.get('/t', (req, res) => res.json(toTravelerDto(traveler, req.get('x-role'))));
    const rana = await request(app).get('/t').set('x-role', 'CUSTOMER');
    expect(rana.text).toContain('**372');
    expect(rana.text).not.toContain('LR1048372');
    const nour = await request(app).get('/t').set('x-role', 'AGENT');
    expect(nour.text).toContain('LR1048372');
  });
});

describe('log redaction', () => {
  test('passwords, tokens and passport numbers are hidden at any depth', () => {
    const out = redact({
      email: 'rana@example.com',
      password: 'Travel2027',
      newPassword: 'x',
      token: 'abc',
      travelers: [{ fullName: 'Rana', passportNo: 'LR1048372' }],
      headers: { authorization: 'Bearer x', cookie: 'bbtms.sid=1' },
    });
    expect(JSON.stringify(out)).not.toMatch(/Travel2027|LR1048372|Bearer|bbtms\.sid|"abc"/);
    expect(out.email).toBe('rana@example.com');
    expect(out.travelers[0].fullName).toBe('Rana');
  });
});

describe('NFR-SEC-01 HTTPS only', () => {
  const appWith = (enabled) => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(httpsOnly({ enabled }));
    app.get('*', (_req, res) => res.send('ok'));
    return app;
  };

  test('TC-SEC-01-01 plain HTTP through the proxy gets a 301 to the same address on HTTPS', async () => {
    const res = await request(appWith(true))
      .get('/api/v1/packages?page=2')
      .set('Host', 'beyondborders.example')
      .set('X-Forwarded-Proto', 'http');
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe('https://beyondborders.example/api/v1/packages?page=2');
  });

  test('HTTPS requests and the proxy health check (no header) pass through', async () => {
    await request(appWith(true)).get('/').set('X-Forwarded-Proto', 'https').expect(200);
    await request(appWith(true)).get('/api/v1/health/live').expect(200);
  });

  test('off outside production', async () => {
    await request(appWith(false)).get('/').set('X-Forwarded-Proto', 'http').expect(200);
  });

  test('the real app sends HSTS and the CSP upgrade-insecure-requests rule', async () => {
    const res = await request(createApp()).get('/api/v1/health/live').expect(200);
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['content-security-policy']).toMatch(/upgrade-insecure-requests/);
  });
});
