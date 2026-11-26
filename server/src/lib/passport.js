// Passport numbers (NFR-SEC-03). The ONE place that turns a traveler row into API output.
//
// Storing:  const { passportNoEncrypted, passportLast3 } = protectPassport(input.passportNo);
// Sending:  res.json(toTravelerDto(traveler, req.session.user.role));
//
// - Agents and administrators see the full number (decrypted here, only for them).
// - Customers see only the last 3 characters, as "**372", in the page AND in the raw API response.
// - The encrypted value never leaves the server, whoever asks.
const { encrypt, decrypt } = require('./crypto');

const STAFF_ROLES = new Set(['AGENT', 'ADMINISTRATOR']);

// Passport numbers are stored upper-case without spaces, so "lr 1048372" and "LR1048372" are the same.
const normalizePassportNo = (value) => String(value).replace(/\s+/g, '').toUpperCase();

function protectPassport(passportNo) {
  const clean = normalizePassportNo(passportNo);
  if (clean.length < 3) throw new Error('A passport number needs at least 3 characters.');
  return { passportNoEncrypted: encrypt(clean), passportLast3: clean.slice(-3) };
}

const maskPassport = (last3) => `**${last3}`;

// viewerRole: 'CUSTOMER' | 'AGENT' | 'ADMINISTRATOR'. Unknown roles are treated as customers (least access).
function toTravelerDto(traveler, viewerRole) {
  const isStaff = STAFF_ROLES.has(viewerRole);
  return {
    id: traveler.id,
    fullName: traveler.fullName,
    dateOfBirth: traveler.dateOfBirth,
    passportExpiry: traveler.passportExpiry,
    passportNo: isStaff ? decrypt(traveler.passportNoEncrypted) : maskPassport(traveler.passportLast3),
    passportMasked: !isStaff,
  };
}

module.exports = { protectPassport, toTravelerDto, maskPassport, normalizePassportNo };
