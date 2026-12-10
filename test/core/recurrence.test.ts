import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  advanceRecurringTask,
  formatRRule,
  nextOccurrenceAfter,
  occurrences,
  occurrencesBetween,
  parseRRule,
  pinRRule,
  remindersBetween,
  RRuleError,
  shiftRRule,
  type Series,
} from '../../src/core/recurrence.ts';
import { buildItem } from '../../src/core/items.ts';
import { addDays, localToMs, minutesBetween } from '../../src/core/time.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';

const TZ = 'Europe/Helsinki';
const starts = (series: Series, from: string, to: string) => occurrencesBetween(series, from, to, TZ).map((o) => o.start);
const utc = (local: string) => new Date(localToMs(local, TZ)).toISOString();

describe('parsing rules', () => {
  it('round-trips the supported parts', () => {
    for (const rule of [
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE',
      'FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270630',
      'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU;COUNT=5',
    ]) {
      assert.equal(formatRRule(parseRRule(rule, TZ), TZ), rule);
    }
  });

  it('converts a UTC UNTIL to local time and back', () => {
    const rule = parseRRule('FREQ=DAILY;UNTIL=20270131T215900Z', TZ);
    assert.equal(rule.until, '2027-01-31T23:59');
    assert.equal(formatRRule(rule, TZ), 'FREQ=DAILY;UNTIL=20270131T215900Z');
  });

  it('rejects what it cannot expand correctly', () => {
    for (const bad of ['FREQ=HOURLY', 'FREQ=WEEKLY;BYHOUR=9', 'FREQ=WEEKLY;BYDAY=2TU', 'FREQ=DAILY;COUNT=2;UNTIL=20270101', 'BYDAY=MO', 'FREQ=DAILY;INTERVAL=0']) {
      assert.throws(() => parseRRule(bad, TZ), RRuleError, bad);
    }
  });
});

describe('expanding rules', () => {
  it('daily with COUNT keeps start time and duration', () => {
    const occ = occurrencesBetween({ start: '2026-12-07T08:00', end: '2026-12-07T08:30', rrule: 'FREQ=DAILY;COUNT=3' }, '2026-12-01', '2026-12-31', TZ);
    assert.deepEqual(
      occ.map((o) => [o.start, o.end]),
      [
        ['2026-12-07T08:00', '2026-12-07T08:30'],
        ['2026-12-08T08:00', '2026-12-08T08:30'],
        ['2026-12-09T08:00', '2026-12-09T08:30'],
      ],
    );
  });

  it('every other day until an inclusive date', () => {
    assert.deepEqual(starts({ start: '2026-12-07', end: null, rrule: 'FREQ=DAILY;INTERVAL=2;UNTIL=20261213' }, '2026-12-01', '2026-12-31'), [
      '2026-12-07',
      '2026-12-09',
      '2026-12-11',
      '2026-12-13',
    ]);
  });

  it('weekly on several days and every other week', () => {
    const gym = { start: '2026-12-08T17:00', end: '2026-12-08T18:00', rrule: 'FREQ=WEEKLY;BYDAY=TU,TH' };
    assert.deepEqual(starts(gym, '2026-12-07', '2026-12-20'), ['2026-12-08T17:00', '2026-12-10T17:00', '2026-12-15T17:00', '2026-12-17T17:00']);
    assert.deepEqual(starts({ start: '2026-12-07', end: null, rrule: 'FREQ=WEEKLY;INTERVAL=2' }, '2026-12-01', '2027-01-20'), [
      '2026-12-07',
      '2026-12-21',
      '2027-01-04',
      '2027-01-18',
    ]);
  });

  it('counts the start as the first occurrence even when it does not match the rule', () => {
    assert.deepEqual(starts({ start: '2026-12-07', end: null, rrule: 'FREQ=WEEKLY;BYDAY=WE;COUNT=3' }, '2026-12-01', '2027-12-31'), [
      '2026-12-07',
      '2026-12-09',
      '2026-12-16',
    ]);
  });

  it('skips months without the day, as RFC 5545 says', () => {
    assert.deepEqual(starts({ start: '2026-12-31', end: null, rrule: 'FREQ=MONTHLY;COUNT=4' }, '2026-12-01', '2027-12-31'), [
      '2026-12-31',
      '2027-01-31',
      '2027-03-31',
      '2027-05-31',
    ]);
    assert.deepEqual(starts({ start: '2028-02-29', end: null, rrule: 'FREQ=YEARLY;COUNT=3' }, '2028-01-01', '2040-12-31'), [
      '2028-02-29',
      '2032-02-29',
      '2036-02-29',
    ]);
    // Without BYMONTH, a yearly BYMONTHDAY picks that day in every month (RFC 5545).
    assert.deepEqual(starts({ start: '2026-01-01', end: null, rrule: 'FREQ=YEARLY;BYMONTHDAY=1;COUNT=3' }, '2026-01-01', '2026-12-31'), [
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
    ]);
    assert.deepEqual(starts({ start: '2026-01-31', end: null, rrule: 'FREQ=YEARLY;BYMONTHDAY=-1' }, '2026-01-01', '2026-03-31'), [
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ]);
  });

  it('numbered weekdays: second Tuesday, last Friday, last workday, last Sunday of March', () => {
    assert.deepEqual(starts({ start: '2026-12-08', end: null, rrule: 'FREQ=MONTHLY;BYDAY=2TU' }, '2026-12-01', '2027-03-31'), [
      '2026-12-08',
      '2027-01-12',
      '2027-02-09',
      '2027-03-09',
    ]);
    assert.deepEqual(starts({ start: '2026-12-25', end: null, rrule: 'FREQ=MONTHLY;BYDAY=-1FR' }, '2026-12-01', '2027-03-31'), [
      '2026-12-25',
      '2027-01-29',
      '2027-02-26',
      '2027-03-26',
    ]);
    assert.deepEqual(
      starts({ start: '2026-12-31', end: null, rrule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1' }, '2026-12-01', '2027-03-31'),
      ['2026-12-31', '2027-01-29', '2027-02-26', '2027-03-31'],
    );
    assert.deepEqual(starts({ start: '2027-03-28', end: null, rrule: 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU' }, '2027-01-01', '2029-12-31'), [
      '2027-03-28',
      '2028-03-26',
      '2029-03-25',
    ]);
  });

  it('leaves out exdates', () => {
    const lecture = { start: '2026-12-07T10:15', end: '2026-12-07T12:00', rrule: 'FREQ=WEEKLY', exdates: ['2026-12-14T10:15'] };
    assert.deepEqual(starts(lecture, '2026-12-01', '2026-12-27'), ['2026-12-07T10:15', '2026-12-21T10:15']);
  });

  it('skips ahead in long series without losing the rhythm', () => {
    const since2020 = { start: '2020-01-06', end: null, rrule: 'FREQ=WEEKLY;INTERVAL=2' };
    assert.deepEqual(starts(since2020, '2026-12-07', '2026-12-20'), ['2026-12-14']);
  });

  it('includes multi-day events that started before the range', () => {
    const trip = { start: '2026-12-18', end: '2026-12-20', rrule: null };
    assert.equal(starts(trip, '2026-12-19', '2026-12-25').length, 1);
    assert.equal(starts(trip, '2026-12-21', '2026-12-25').length, 0);
  });

  it('finds the next occurrence after a date', () => {
    const series = { start: '2026-12-07T10:15', end: null, rrule: 'FREQ=WEEKLY;BYDAY=MO,TH' };
    assert.equal(nextOccurrenceAfter(series, '2026-12-07', TZ)?.start, '2026-12-10T10:15');
    assert.equal(nextOccurrenceAfter({ ...series, rrule: 'FREQ=WEEKLY;COUNT=1' }, '2026-12-07', TZ), null);
  });
});

describe('daylight saving time (Europe/Helsinki)', () => {
  it('keeps a weekly lecture at 10:15 local while its UTC time moves', () => {
    const lecture = { start: '2027-03-22T10:15', end: '2027-03-22T12:00', rrule: 'FREQ=WEEKLY' };
    const [before, after] = starts(lecture, '2027-03-22', '2027-03-29');
    assert.deepEqual([before, after], ['2027-03-22T10:15', '2027-03-29T10:15']);
    assert.equal(utc(before), '2027-03-22T08:15:00.000Z');
    assert.equal(utc(after), '2027-03-29T07:15:00.000Z');
  });

  it('moves a start in the spring gap forward and keeps the rule key', () => {
    const occ = occurrencesBetween({ start: '2027-03-27T03:30', end: null, rrule: 'FREQ=DAILY' }, '2027-03-27', '2027-03-29', TZ);
    assert.deepEqual(
      occ.map((o) => [o.key, o.start]),
      [
        ['2027-03-27T03:30', '2027-03-27T03:30'],
        ['2027-03-28T03:30', '2027-03-28T04:30'],
        ['2027-03-29T03:30', '2027-03-29T03:30'],
      ],
    );
  });

  it('uses the first of two 03:30s on the autumn night', () => {
    const [occ] = occurrencesBetween({ start: '2026-10-24T03:30', end: null, rrule: 'FREQ=DAILY' }, '2026-10-25', '2026-10-25', TZ);
    assert.equal(occ.start, '2026-10-25T03:30');
    assert.equal(utc(occ.start), '2026-10-25T00:30:00.000Z');
  });

  it('keeps wall-clock end times across the change', () => {
    const night = { start: '2027-03-27T22:00', end: '2027-03-28T06:00', rrule: 'FREQ=DAILY;COUNT=2' };
    const occ = occurrencesBetween(night, '2027-03-27', '2027-03-29', TZ);
    assert.deepEqual(
      occ.map((o) => o.end),
      ['2027-03-28T06:00', '2027-03-29T06:00'],
    );
    assert.equal(minutesBetween(occ[0].start, occ[0].end!, TZ), 7 * 60);
    assert.equal(minutesBetween(occ[1].start, occ[1].end!, TZ), 8 * 60);
  });
});

describe('COUNT rules far from their start', () => {
  const rules = [
    'FREQ=DAILY;COUNT=10000',
    'FREQ=DAILY;INTERVAL=3;BYDAY=MO,FR;COUNT=900',
    'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=600',
    'FREQ=MONTHLY;BYDAY=-1FR;COUNT=120',
    'FREQ=MONTHLY;BYMONTHDAY=31;COUNT=50',
    'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;COUNT=5',
  ];

  it('skips ahead and still ends at the right occurrence', () => {
    for (const rrule of rules) {
      const series: Series = { start: '2000-01-01T09:00', end: '2000-01-01T10:00', rrule, exdates: ['2000-01-03T09:00'] };
      const all = [...occurrences(series, undefined, TZ)];
      const last = all[all.length - 1].start.slice(0, 10);
      for (const [from, to] of [
        [addDays(last, -40), addDays(last, 40)],
        [addDays(last, -400), addDays(last, -300)],
        [addDays(last, 1), addDays(last, 500)],
      ]) {
        const expected = all.filter((o) => o.start.slice(0, 10) >= from && o.start.slice(0, 10) <= to).map((o) => o.start);
        assert.deepEqual(starts(series, from, to), expected, `${rrule} ${from}…${to}`);
      }
    }
    assert.deepEqual(starts({ start: '2000-01-01T09:00', end: null, rrule: 'FREQ=DAILY;COUNT=10000' }, '2027-05-17', '2027-05-20'), ['2027-05-17T09:00', '2027-05-18T09:00']);
  });

  it('costs about as much as a rule without COUNT', () => {
    const t = performance.now();
    for (let i = 0; i < 50; i++) {
      for (const rrule of rules) occurrencesBetween({ start: `2000-01-0${(i % 9) + 1}T09:00`, end: null, rrule }, '2027-01-01', '2027-01-31', TZ);
    }
    const items = Array.from({ length: 200 }, (_, i) =>
      buildItem({ type: 'event', title: 'Daily', start: '2000-01-01T09:00', end: '2000-01-01T10:00', rrule: 'FREQ=DAILY;COUNT=10000', reminders: [10] }, `01ke${String(i).padStart(22, '0')}`, '2026-12-01T00:00:00.000Z'),
    );
    remindersBetween(items, localToMs('2027-01-05T08:50', TZ), localToMs('2027-01-05T08:51', TZ), TZ);
    assert.ok(performance.now() - t < 3000, `took ${Math.round(performance.now() - t)} ms`);
  });
});

describe('editing recurring items', () => {
  it('shifts weekdays and the end when a series moves', () => {
    assert.equal(shiftRRule('FREQ=WEEKLY;BYDAY=TU,TH', 1, '2026-12-09', TZ), 'FREQ=WEEKLY;BYDAY=WE,FR');
    assert.equal(shiftRRule('FREQ=WEEKLY;BYDAY=MO;UNTIL=20261218', -2, '2026-12-05', TZ), 'FREQ=WEEKLY;BYDAY=SA;UNTIL=20261216');
  });

  it('works out month days and numbered weekdays again from the new start', () => {
    assert.equal(shiftRRule('FREQ=MONTHLY;BYMONTHDAY=28', 5, '2026-02-02T09:00', TZ), 'FREQ=MONTHLY;BYMONTHDAY=2');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYMONTHDAY=1', -1, '2026-01-31', TZ), 'FREQ=MONTHLY;BYMONTHDAY=31');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYMONTHDAY=-1', -1, '2026-01-30', TZ), 'FREQ=MONTHLY;BYMONTHDAY=-2');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYDAY=1MO', 1, '2026-09-08', TZ), 'FREQ=MONTHLY;BYDAY=2TU');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYDAY=4TH', 1, '2026-12-25', TZ), 'FREQ=MONTHLY;BYDAY=4FR');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYDAY=4FR', 7, '2026-01-30', TZ), 'FREQ=MONTHLY;BYDAY=-1FR');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYDAY=-1FR', -7, '2026-12-18', TZ), 'FREQ=MONTHLY;BYDAY=-2FR');
    assert.equal(shiftRRule('FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 7, '2027-04-04', TZ), 'FREQ=YEARLY;BYMONTH=4;BYDAY=1SU');
    assert.equal(shiftRRule('FREQ=MONTHLY;BYMONTHDAY=1,15', 1, '2026-12-02', TZ), 'FREQ=MONTHLY;BYMONTHDAY=2,16');
    // The dragged series now repeats on the day it was dropped on, in every month.
    assert.deepEqual(starts({ start: '2026-02-02T09:00', end: null, rrule: shiftRRule('FREQ=MONTHLY;BYMONTHDAY=28', 5, '2026-02-02', TZ) }, '2026-02-01', '2026-04-30'), [
      '2026-02-02T09:00',
      '2026-03-02T09:00',
      '2026-04-02T09:00',
    ]);
    assert.throws(() => shiftRRule('FREQ=MONTHLY;BYMONTHDAY=1,15', -1, '2026-11-30', TZ), RRuleError);
    assert.throws(() => shiftRRule('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 1, '2027-01-01', TZ), RRuleError);
  });

  it('pins the implicit day so one occurrence can move alone', () => {
    assert.equal(pinRRule('FREQ=WEEKLY', '2026-12-07', TZ), 'FREQ=WEEKLY;BYDAY=MO');
    assert.equal(pinRRule('FREQ=MONTHLY', '2026-12-15', TZ), 'FREQ=MONTHLY;BYMONTHDAY=15');
    assert.equal(pinRRule('FREQ=YEARLY', '2026-12-24', TZ), 'FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24');
    assert.equal(pinRRule('FREQ=DAILY', '2026-12-24', TZ), 'FREQ=DAILY');
  });
});

describe('completing recurring tasks', () => {
  const task = (fields: Partial<Item>) => ({ due: null, start: null, end: null, rrule: null, exdates: [], ...fields });

  it('moves to the next regular day after today', () => {
    const weekly = task({ due: '2026-12-07', rrule: 'FREQ=WEEKLY' });
    assert.equal(advanceRecurringTask(weekly, '2026-12-10', TZ)?.due, '2026-12-14'); // done late
    assert.equal(advanceRecurringTask(weekly, '2026-12-06', TZ)?.due, '2026-12-14'); // done early
    assert.equal(advanceRecurringTask(task({ due: '2026-11-16', rrule: 'FREQ=WEEKLY' }), '2026-12-07', TZ)?.due, '2026-12-14');
  });

  it('keeps due times and moves the time block along', () => {
    const blocked = task({ due: '2026-12-07T16:00', start: '2026-12-07T14:00', end: '2026-12-07T15:00', rrule: 'FREQ=WEEKLY' });
    assert.deepEqual(advanceRecurringTask(blocked, '2026-12-07', TZ), {
      due: '2026-12-14T16:00',
      start: '2026-12-14T14:00',
      end: '2026-12-14T15:00',
      exdates: [],
    });
  });

  it('counts down COUNT and stops at the end of the series', () => {
    const first = advanceRecurringTask(task({ due: '2026-12-07', rrule: 'FREQ=DAILY;COUNT=3' }), '2026-12-07', TZ)!;
    assert.deepEqual([first.due, first.rrule], ['2026-12-08', 'FREQ=DAILY;COUNT=2']);
    const second = advanceRecurringTask(task({ due: first.due, rrule: first.rrule }), '2026-12-08', TZ)!;
    assert.deepEqual([second.due, second.rrule], ['2026-12-09', 'FREQ=DAILY;COUNT=1']);
    assert.equal(advanceRecurringTask(task({ due: second.due, rrule: second.rrule }), '2026-12-09', TZ), null);
    assert.equal(advanceRecurringTask(task({ due: '2026-12-07', rrule: 'FREQ=WEEKLY;UNTIL=20261210' }), '2026-12-07', TZ), null);
  });

  it('stays on the pattern after one occurrence was postponed', () => {
    const postponed = task({ due: '2026-12-08', rrule: pinRRule('FREQ=WEEKLY', '2026-12-07', TZ) });
    assert.equal(advanceRecurringTask(postponed, '2026-12-08', TZ)?.due, '2026-12-14');
  });
});

describe('reminders', () => {
  let n = 0;
  const item = (input: ItemInput): Item => buildItem(input, `01kd${String(n++).padStart(22, '0')}`, '2026-12-01T00:00:00.000Z');
  const window = (fromLocal: string, toLocal: string) => [localToMs(fromLocal, TZ), localToMs(toLocal, TZ)] as const;

  it('fires before events, for every occurrence, and at 09:00 for all-day items', () => {
    const dentist = item({ type: 'event', title: 'Dentist', start: '2026-12-10T08:30', end: '2026-12-10T09:15', reminders: [60] });
    const gym = item({ type: 'event', title: 'Gym', start: '2026-12-08T17:00', rrule: 'FREQ=WEEKLY;BYDAY=TU,TH', reminders: [15] });
    const birthday = item({ type: 'event', title: 'Birthday', start: '2026-12-24', end: '2026-12-24', reminders: [1440] });
    const all = [dentist, gym, birthday];

    const morning = remindersBetween(all, ...window('2026-12-10T07:00', '2026-12-10T08:00'), TZ);
    assert.deepEqual(
      morning.map((r) => [r.itemId, new Date(r.at).toISOString()]),
      [[dentist.id, '2026-12-10T05:30:00.000Z']],
    );
    const week = remindersBetween(all, ...window('2026-12-07T00:00', '2026-12-14T00:00'), TZ).filter((r) => r.itemId === gym.id);
    assert.deepEqual(
      week.map((r) => r.start),
      ['2026-12-08T17:00', '2026-12-10T17:00'],
    );
    const [eve] = remindersBetween(all, ...window('2026-12-23T00:00', '2026-12-24T00:00'), TZ);
    assert.equal(new Date(eve.at).toISOString(), '2026-12-23T07:00:00.000Z');
  });

  it('does not remind about finished tasks', () => {
    const open = item({ type: 'task', title: 'Essay', due: '2026-12-11T14:00', reminders: [30] });
    const done = item({ type: 'task', title: 'Old', due: '2026-12-11T14:00', reminders: [30], status: 'done' });
    const hits = remindersBetween([open, done], ...window('2026-12-11T13:00', '2026-12-11T14:00'), TZ);
    assert.deepEqual(
      hits.map((r) => r.itemId),
      [open.id],
    );
  });
});
