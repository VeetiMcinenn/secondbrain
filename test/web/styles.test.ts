import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minuteOfDay, stripLayout } from '../../src/web/lib/daylight.ts';
import { placeForSun, readStyle, schemeFor } from '../../src/web/lib/styles.ts';
import { daylightMinutes, HELSINKI, sunTimes, sunUp } from '../../src/web/lib/sun.ts';

const near = (actual: number | null, iso: string, minutes = 3) => {
  assert.ok(actual !== null, 'expected a time');
  const diff = Math.abs(actual - Date.parse(iso)) / 60_000;
  assert.ok(diff <= minutes, `${new Date(actual).toISOString()} is ${diff.toFixed(1)} min from ${iso}`);
};

test('sun times in Helsinki in December and at midsummer', () => {
  const dec = sunTimes('2026-12-09', HELSINKI.lat, HELSINKI.lon);
  near(dec.rise, '2026-12-09T07:10:00Z'); // 09:10 local (timeanddate.com)
  near(dec.set, '2026-12-09T13:13:00Z'); // 15:13 local
  assert.equal(dec.polar, null);
  const jun = sunTimes('2026-06-21', HELSINKI.lat, HELSINKI.lon);
  near(jun.rise, '2026-06-21T00:54:00Z'); // 03:54 local
  near(jun.set, '2026-06-21T19:50:00Z'); // 22:50 local
  assert.ok(daylightMinutes(jun) > 18 * 60);
  assert.ok(Math.abs(daylightMinutes(dec) - 363) <= 3); // 6 h 03 min
});

test('polar night and midnight sun in Utsjoki', () => {
  const winter = sunTimes('2026-12-21', 69.9, 27.0);
  assert.equal(winter.polar, 'night');
  assert.equal(sunUp(winter, Date.parse('2026-12-21T10:00:00Z')), false);
  assert.equal(daylightMinutes(winter), 0);
  const summer = sunTimes('2026-06-21', 69.9, 27.0);
  assert.equal(summer.polar, 'day');
  assert.equal(sunUp(summer, Date.parse('2026-06-21T23:00:00Z')), true);
});

test('styles: unknown values fall back to classic', () => {
  assert.equal(readStyle('console'), 'console');
  assert.equal(readStyle('nope'), 'classic');
  assert.equal(readStyle(null), 'classic');
});

test('schemeFor: setting, dark-only and sky styles', () => {
  const base = { theme: 'system', systemDark: false, now: Date.parse('2026-12-09T10:00:00Z'), date: '2026-12-09', place: null };
  assert.equal(schemeFor({ ...base, style: 'classic' }), 'light');
  assert.equal(schemeFor({ ...base, style: 'classic', systemDark: true }), 'dark');
  assert.equal(schemeFor({ ...base, style: 'swiss', theme: 'dark' }), 'dark');
  assert.equal(schemeFor({ ...base, style: 'console', theme: 'light' }), 'dark');
  assert.equal(schemeFor({ ...base, style: 'glass' }), 'dark');
  // Daylight: 12:00 Helsinki is light, 16:00 is after sunset, 08:00 before sunrise.
  assert.equal(schemeFor({ ...base, style: 'daylight', theme: 'dark' }), 'light');
  assert.equal(schemeFor({ ...base, style: 'daylight', now: Date.parse('2026-12-09T14:00:00Z') }), 'dark');
  assert.equal(schemeFor({ ...base, style: 'daylight', now: Date.parse('2026-12-09T06:00:00Z') }), 'dark');
});

test('placeForSun prefers the weather place, then the commute start', () => {
  assert.deepEqual(placeForSun({ weatherPlace: { name: 'X', lat: 61.5, lon: 23.8 }, commuteHome: { lat: 60.2, lon: 24.9 } }), { lat: 61.5, lon: 23.8 });
  assert.deepEqual(placeForSun({ weatherPlace: null, commuteHome: { label: 'Home', lat: 60.2, lon: 24.9 } }), { lat: 60.2, lon: 24.9 });
  assert.equal(placeForSun({ commuteHome: { lat: 'x', lon: null } }), null);
  assert.equal(placeForSun({}), null);
});

test('stripLayout: hour range, lanes for overlaps, sun and now positions', () => {
  const d = '2026-12-09';
  const items = [
    { key: 'a', label: 'Lecture', kind: 'event' as const, start: `${d}T12:15`, end: `${d}T14:00` },
    { key: 'b', label: 'Cover letter', kind: 'event' as const, start: `${d}T13:00`, end: `${d}T14:30` },
    { key: 'c', label: '7', kind: 'trip' as const, start: `${d}T11:55`, end: `${d}T12:08` },
    { key: 'd', label: 'Late', kind: 'event' as const, start: `${d}T21:00`, end: `${d}T22:00` },
  ];
  const l = stripLayout(items, d, 9 * 60 + 17, 15 * 60 + 13, 9 * 60 + 30);
  assert.equal(l.from, 7);
  assert.equal(l.to, 22);
  const lane = Object.fromEntries(l.blocks.map((b) => [b.key, b.lane]));
  assert.equal(lane.c, 0);
  assert.notEqual(lane.a, lane.b); // overlapping → different lanes
  assert.equal(l.lanes, 2);
  const span = (22 - 7) * 60;
  assert.ok(Math.abs((l.now as number) - ((9 * 60 + 30 - 420) / span) * 100) < 0.01);
  assert.ok(l.rise !== null && l.set !== null && l.rise < l.set);
  // An event from yesterday into today is clipped at midnight.
  assert.equal(minuteOfDay('2026-12-08T23:00', d), 0);
  assert.equal(minuteOfDay('2026-12-10T01:00', d), 1440);
  // Not today: no now line.
  assert.equal(stripLayout([], d, null, null, null).now, null);
});
