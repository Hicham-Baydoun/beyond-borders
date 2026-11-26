import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agencyDateTimeToIso, formatWindow } from './agencyTime.js';

test('Beirut winter time is UTC+2', () => {
  assert.equal(agencyDateTimeToIso('2027-03-10', '01:00'), '2027-03-09T23:00:00.000Z');
});

test('Beirut summer time is UTC+3', () => {
  assert.equal(agencyDateTimeToIso('2027-07-10', '01:00'), '2027-07-09T22:00:00.000Z');
});

test('a window is shown in agency time', () => {
  assert.equal(formatWindow('2027-03-09T23:00:00Z', '2027-03-10T00:00:00Z'), 'Wed 10 Mar, 01:00-02:00');
});
