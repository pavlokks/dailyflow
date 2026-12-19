import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateTimeToInstant, normalizeLegacyDateOnlyDeadline, parseUserDateTime, parseUserDeadline } from '../utils/zonedDateTime.js';

test('parses datetime-local as the user wall time in their profile timezone', () => {
  assert.equal(parseUserDateTime('2026-11-28T09:30', 'Europe/Kyiv').toISOString(), '2026-11-28T07:30:00.000Z');
  assert.equal(parseUserDateTime('2026-11-28T09:30', 'America/New_York').toISOString(), '2026-11-28T14:30:00.000Z');
});

test('date-only deadlines remain due through the end of that local date', () => {
  assert.equal(parseUserDeadline('2026-11-28', 'Europe/Kyiv').toISOString(), '2026-11-28T21:59:59.999Z');
  assert.equal(parseUserDeadline('2026-11-28', 'America/New_York').toISOString(), '2026-11-29T04:59:59.999Z');
});

test('legacy UTC-midnight date-only deadlines normalize to the end of the user local date', () => {
  assert.equal(normalizeLegacyDateOnlyDeadline(new Date('2026-11-28T00:00:00.000Z'), 'Europe/Kyiv').toISOString(), '2026-11-28T21:59:59.999Z');
  assert.equal(normalizeLegacyDateOnlyDeadline(new Date('2026-11-28T10:15:00.000Z'), 'Europe/Kyiv').toISOString(), '2026-11-28T10:15:00.000Z');
});

test('zoned wall-time conversion respects daylight-saving offsets', () => {
  assert.equal(localDateTimeToInstant('2026-07-15', '09:00', 'Europe/Kyiv').toISOString(), '2026-07-15T06:00:00.000Z');
  assert.throws(() => localDateTimeToInstant('2026-03-08', '02:30', 'America/New_York'), /invalid/);
});

test('explicitly zoned event instants remain unchanged', () => {
  assert.equal(parseUserDateTime('2026-11-28T07:30:00.000Z', 'Europe/Kyiv').toISOString(), '2026-11-28T07:30:00.000Z');
  assert.throws(() => parseUserDateTime('2026-11-28T09:30', 'Invalid/Zone'), /IANA/);
});
