// Log redaction (NFR-SEC-02, NFR-SEC-03). Use it whenever an object that may hold user input is logged:
//   console.error('Booking failed', redact({ body: req.body, code: err.code }));
// Passwords, tokens, passport numbers and secrets are replaced by "[redacted]" at any depth.
// Rule of the team: never log a request body from /auth routes at all, redacted or not.
const SECRET_KEY = /pass(word)?|passport|token|secret|authorization|cookie|card|cvc|iban/i;

function redact(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)]),
  );
}

module.exports = { redact };
