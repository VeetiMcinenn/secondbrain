import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDays,
  addMinutesLocal,
  diffDays,
  isDate,
  isDateTime,
  isoWeek,
  localToMs,
  minutesBetween,
  msToLocal,
  normalizeLocal,
  startOfWeek,
  today,
  weekday,
} from '../../src/core/time.ts';

const TZ = 'Europe/Helsinki';
const iso = (ms: number): string => new Date(ms).toISOString();

describe('date validation', () => {
  it('accepts real dates and local date-times only', () => {
    assert.ok(isDate('2028-02-29'));
    assert.ok(!isDate('2027-02-29'));
    assert.ok(!isDate('2026-13-01'));
    assert.ok(isDateTime('2026-12-07T23:59'));
    assert.ok(!isDateTime('2026-12-07T24:00'));
    assert.ok(!isDateTime('2026-12-07 10:00'));
  });
});

describe('calendar arithmetic', () => {
  it('adds days across months and years', () => {
    assert.equal(addDays('2026-12-30', 3), '2027-01-02');
    assert.equal(addDays('2028-03-01', -1), '2028-02-29');
    assert.equal(diffDays('2026-12-07', '2027-01-07'), 31);
  });

  it('starts weeks on Monday', () => {
    assert.equal(weekday('2026-12-07'), 1); // Monday
    assert.equal(weekday('2026-12-13'), 7); // Sunday
    assert.equal(startOfWeek('2026-12-13'), '2026-12-07');
    assert.equal(startOfWeek('2026-12-07'), '2026-12-07');
  });

  it('numbers weeks per ISO 8601', () => {
    assert.deepEqual(isoWeek('2026-12-07'), { year: 2026, week: 50 });
    assert.deepEqual(isoWeek('2026-01-01'), { year: 2026, week: 1 }); // a Thursday
    assert.deepEqual(isoWeek('2027-01-01'), { year: 2026, week: 53 }); // 2026 has 53 weeks
    assert.deepEqual(isoWeek('2027-01-04'), { year: 2027, week: 1 });
    assert.deepEqual(isoWeek('2025-12-29'), { year: 2026, week: 1 });
  });
});

describe('time zones (Europe/Helsinki)', () => {
  it('knows "today" in Helsinki, not UTC', () => {
    // 22:30 UTC on 7 Dec is already 00:30 on 8 Dec in Helsinki (UTC+2).
    assert.equal(today(TZ, new Date('2026-12-07T22:30:00Z')), '2026-12-08');
    assert.equal(today('UTC', new Date('2026-12-07T22:30:00Z')), '2026-12-07');
  });

  it('uses +2 in winter and +3 in summer', () => {
    assert.equal(iso(localToMs('2026-12-07T10:00', TZ)), '2026-12-07T08:00:00.000Z');
    assert.equal(iso(localToMs('2027-06-07T10:00', TZ)), '2027-06-07T07:00:00.000Z');
  });

  it('moves a time inside the spring-forward gap one hour later', () => {
    // 28 Mar 2027: clocks jump 03:00 → 04:00, so 03:30 does not exist.
    assert.equal(iso(localToMs('2027-03-28T03:30', TZ)), '2027-03-28T01:30:00.000Z');
    assert.equal(normalizeLocal('2027-03-28T03:30', TZ), '2027-03-28T04:30');
  });

  it('picks the first of two identical times when clocks fall back', () => {
    // 25 Oct 2026: clocks go 04:00 → 03:00, so 03:30 happens twice; RFC 5545 says use the first.
    assert.equal(iso(localToMs('2026-10-25T03:30', TZ)), '2026-10-25T00:30:00.000Z');
    assert.equal(msToLocal('2026-10-25T01:30:00.000Z', TZ), '2026-10-25T03:30'); // the second one
  });

  it('measures real durations across DST changes', () => {
    assert.equal(minutesBetween('2027-03-28T00:00', '2027-03-28T06:00', TZ), 300); // 23-hour day
    assert.equal(minutesBetween('2026-10-25T00:00', '2026-10-25T06:00', TZ), 420); // 25-hour day
    assert.equal(addMinutesLocal('2027-03-28T02:30', 60, TZ), '2027-03-28T04:30');
  });
});
