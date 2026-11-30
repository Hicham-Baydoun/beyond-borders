// Unit tests for the security helpers: passports (KAN-74, NFR-SEC-03), encryption and email tokens
// (KAN-24, KAN-74), log redaction, the HTTPS redirect (KAN-73), role checks and session-ended messages
// (KAN-25, KAN-75, FR-ACC-04). No database.
const { protectPassport, toTravelerDto, maskPassport, normalizePassportNo } = require('../../src/lib/passport');
const { encrypt, decrypt, newToken, hashToken } = require('../../src/lib/crypto');
const { redact } = require('../../src/lib/redact');
const { httpsOnly } = require('../../src/middleware/httpsOnly');
const { requireAuth, requireRole, Roles } = require('../../src/middleware/auth');
const { roleAllows, isStaffRole, STAFF_ROLES } = require('@bb/shared');

describe('passports (NFR-SEC-03, KAN-74)', () => {
  test('numbers are normalised: spaces removed, upper-case', () => {
    expect(normalizePassportNo(' lr 104\t8372\n')).toBe('LR1048372');
  });

  test('stored as ciphertext plus the last 3 characters of the normalised number', () => {
    const p = protectPassport('lr 1048372');
    expect(p.passportLast3).toBe('372');
    expect(p.passportNoEncrypted).not.toContain('1048372');
    expect(decrypt(p.passportNoEncrypted)).toBe('LR1048372');
  });

  test('fewer than 3 characters after normalising is refused', () => {
    expect(() => protectPassport(' a b ')).toThrow('A passport number needs at least 3 characters.');
    expect(() => protectPassport('abc')).not.toThrow();
  });

  const row = { id: 7, fullName: 'Rana Khoury', dateOfBirth: '1990-05-01', passportExpiry: '2030-01-01', ...protectPassport('LR1048372') };

  test.each(['AGENT', 'ADMINISTRATOR', 'SUPER_ADMIN'])('%s sees the full number', (role) => {
    expect(toTravelerDto(row, role)).toMatchObject({ passportNo: 'LR1048372', passportMasked: false });
  });

  test.each(['CUSTOMER', undefined, null, 'admin', 'Agent', ''])('role %p sees only the mask (least access)', (role) => {
    expect(toTravelerDto(row, role)).toMatchObject({ passportNo: '**372', passportMasked: true });
  });

  test('the encrypted value and last-3 column never appear in the output', () => {
    for (const role of ['CUSTOMER', 'AGENT']) {
      const dto = toTravelerDto(row, role);
      expect(dto).not.toHaveProperty('passportNoEncrypted');
      expect(dto).not.toHaveProperty('passportLast3');
      expect(JSON.stringify(dto)).not.toContain(row.passportNoEncrypted);
    }
    expect(maskPassport('372')).toBe('**372');
  });
});

describe('encryption and tokens', () => {
  test('round-trips unicode and empty strings; every ciphertext is different', () => {
    for (const s of ['', 'é ü 中文 🙂', 'x'.repeat(5000)]) expect(decrypt(encrypt(s))).toBe(s);
    const set = new Set(Array.from({ length: 50 }, () => encrypt('LR1048372')));
    expect(set.size).toBe(50);
  });

  test('a changed tag, IV or body is refused (GCM authentication)', () => {
    const [iv, tag, data] = encrypt('LR1048372').split('.');
    const flip = (b64) => {
      const b = Buffer.from(b64, 'base64');
      b[0] ^= 1;
      return b.toString('base64');
    };
    expect(() => decrypt([flip(iv), tag, data].join('.'))).toThrow();
    expect(() => decrypt([iv, flip(tag), data].join('.'))).toThrow();
    expect(() => decrypt([iv, tag, flip(data)].join('.'))).toThrow();
    expect(() => decrypt('not-a-ciphertext')).toThrow();
  });

  test('email tokens: 32 random bytes, url-safe; only the SHA-256 hash is stored', () => {
    const { token, tokenHash } = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(tokenHash);
    expect(tokenHash).not.toContain(token);
    expect(newToken().token).not.toBe(token);
  });
});

describe('log redaction', () => {
  test('secret keys are hidden at any depth, in arrays too; other values stay', () => {
    const out = redact({
      email: 'rana@example.com',
      password: 'x',
      newPassword: 'y',
      body: { travelers: [{ fullName: 'Rana', passportNo: 'LR1048372' }] },
      headers: { Authorization: 'Bearer abc', Cookie: 'sid=1' },
      stripe: { card: { number: '4242' }, client_secret: 'pi_secret' },
      iban: 'LB62...',
    });
    expect(out).toEqual({
      email: 'rana@example.com',
      password: '[redacted]',
      newPassword: '[redacted]',
      body: { travelers: [{ fullName: 'Rana', passportNo: '[redacted]' }] },
      headers: { Authorization: '[redacted]', Cookie: '[redacted]' },
      stripe: { card: '[redacted]', client_secret: '[redacted]' },
      iban: '[redacted]',
    });
  });

  test('null, primitives and dates pass through; the input is not changed', () => {
    expect(redact(null)).toBeNull();
    expect(redact('text')).toBe('text');
    const when = new Date('2027-01-01T00:00:00Z');
    expect(redact({ when }).when).toBe(when);
    const input = { token: 'abc' };
    redact(input);
    expect(input.token).toBe('abc');
  });

  test('very deep objects stop at depth 8 instead of recursing forever', () => {
    let deep = { leaf: true };
    for (let i = 0; i < 20; i += 1) deep = { next: deep };
    expect(() => redact(deep)).not.toThrow();
  });
});

describe('HTTPS only (NFR-SEC-01, KAN-73)', () => {
  const run = (headers, { enabled = true, url = '/api/v1/packages?q=a%20b' } = {}) => {
    const res = { redirect: jest.fn() };
    const next = jest.fn();
    const req = { get: (h) => headers[h.toLowerCase()], originalUrl: url };
    httpsOnly({ enabled })(req, res, next);
    return { res, next };
  };

  test('plain HTTP is redirected 301 to the same host, path and query on HTTPS', () => {
    const { res, next } = run({ 'x-forwarded-proto': 'http', host: 'bbtravel.example' });
    expect(res.redirect).toHaveBeenCalledWith(301, 'https://bbtravel.example/api/v1/packages?q=a%20b');
    expect(next).not.toHaveBeenCalled();
  });

  test('the first proxy in a chain decides; case and spaces do not matter', () => {
    expect(run({ 'x-forwarded-proto': ' HTTP , https', host: 'h' }).res.redirect).toHaveBeenCalled();
    expect(run({ 'x-forwarded-proto': 'https, http', host: 'h' }).next).toHaveBeenCalled();
  });

  test('no header (health checks), no host, or switched off: passes through', () => {
    expect(run({ host: 'h' }).next).toHaveBeenCalled();
    expect(run({ 'x-forwarded-proto': 'http' }).next).toHaveBeenCalled();
    expect(run({ 'x-forwarded-proto': 'http', host: 'h' }, { enabled: false }).next).toHaveBeenCalled();
  });
});

describe('roles and route guards (FR-ACC-04)', () => {
  test('a super admin counts as an administrator, but not the other way round', () => {
    expect(roleAllows('SUPER_ADMIN', ['ADMINISTRATOR'])).toBe(true);
    expect(roleAllows('ADMINISTRATOR', ['SUPER_ADMIN'])).toBe(false);
    expect(roleAllows('SUPER_ADMIN', ['AGENT'])).toBe(false); // agent-only routes stay agent-only unless listed
    expect(roleAllows('CUSTOMER', ['AGENT', 'ADMINISTRATOR'])).toBe(false);
    expect(roleAllows(undefined, ['CUSTOMER'])).toBe(false);
  });

  test('staff roles are exactly agent, administrator and super admin', () => {
    expect(STAFF_ROLES).toEqual(['AGENT', 'ADMINISTRATOR', 'SUPER_ADMIN']);
    expect(isStaffRole('CUSTOMER')).toBe(false);
    expect(isStaffRole('agent')).toBe(false);
  });

  const call = (mw, req) => {
    let passed;
    mw(req, {}, (err) => {
      passed = err ?? null;
    });
    return passed;
  };

  test('requireAuth: no session is 401; an ended session explains why', () => {
    expect(call(requireAuth, {})).toMatchObject({ status: 401, message: 'Please log in to continue.' });
    expect(call(requireAuth, { session: {}, sessionEnded: 'SESSION_EXPIRED' })).toMatchObject({
      status: 401,
      message: 'You were logged out after 30 minutes without activity. Log in again to continue.',
      details: { code: 'SESSION_EXPIRED' },
    });
    expect(call(requireAuth, { sessionEnded: 'SESSION_ENDED' }).details).toEqual({ code: 'SESSION_ENDED' });
    expect(call(requireAuth, { session: { user: { role: 'CUSTOMER' } } })).toBeNull();
  });

  test('requireRole: 401 without a user, 403 for the wrong role, pass for the right one', () => {
    const adminOnly = requireRole(Roles.ADMINISTRATOR);
    expect(call(adminOnly, {})).toMatchObject({ status: 401 });
    expect(call(adminOnly, { session: { user: { role: 'AGENT' } } })).toMatchObject({ status: 403 });
    expect(call(adminOnly, { session: { user: { role: 'SUPER_ADMIN' } } })).toBeNull();
    expect(call(requireRole(Roles.SUPER_ADMIN), { session: { user: { role: 'ADMINISTRATOR' } } })).toMatchObject({ status: 403 });
  });
});
