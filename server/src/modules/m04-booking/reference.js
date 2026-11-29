// FR-BKG-04: 6-character booking references, easy to read aloud over the phone.
// The alphabet leaves out 0/O and 1/I/L: 31 characters, so 31^6 is about 887 million codes. booking.reference is @unique,
// and the service retries on the rare clash.
const { randomInt } = require('node:crypto');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 6;

const generateReference = () => Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

module.exports = { generateReference, ALPHABET };
