import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildItem } from '../../src/core/items.ts';
import { startOfWeek } from '../../src/core/time.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';
import {
  calendarEntries,
  layoutDay,
  moveEntry,
  resizeEntry,
  scheduleTask,
  tasksToSchedule,
  viewDays,
  type CalEntry,
} from '../../src/web/lib/calendar.ts';
import { describeRRule, recurrencePresets, reminderLabel, splitEnd, withEnd } from '../../src/web/lib/recurrence-text.ts';

const TZ = 'Europe/Helsinki';
let n = 0;
const make = (input: ItemInput): Item => buildItem(input, `01ke${String(n++).padStart(22, '0')}`, '2026-12-01T00:00:00.000Z');
const one = (item: Item, from: string, to = from): CalEntry => {
  const entries = calendarEntries([item], from, to, TZ);
  assert.ok(entries.length > 0, `no entry for ${item.title} on ${from}`);
  return entries[0];
};

const dentist = make({ type: 'event', title: 'Dentist', start: '2026-12-10T08:30', end: '2026-12-10T09:15' });
const lecture = make({ type: 'event', title: 'Lecture', start: '2026-12-07T10:15', end: '2026-12-07T12:00', rrule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261218' });
const trip = make({ type: 'event', title: 'Ski trip', start: '2026-12-12', end: '2026-12-14' });
const outline = make({ type: 'task', title: 'Write outline', due: '2026-12-08', start: '2026-12-08T13:00', end: '2026-12-08T14:30' });
const water = make({ type: 'task', title: 'Water the plants', due: '2026-12-08', rrule: 'FREQ=DAILY;INTERVAL=3' });

describe('calendar entries', () => {
  it('collects events, tasks, time blocks and deadlines for a week', () => {
    const items = [
      dentist,
      lecture,
      trip,
      outline,
      water,
      make({ type: 'task', title: 'Buy milk', due: '2026-12-09' }),
      make({ type: 'task', title: 'Old task', due: '2026-12-09', status: 'done' }),
      make({ type: 'task', title: 'Essay', due: '2026-12-11T14:00' }),
      make({ type: 'project', title: 'Internship deadline', due: '2026-12-12' }),
      { ...make({ type: 'event', title: 'Deleted', start: '2026-12-09T12:00' }), deletedAt: '2026-12-02T00:00:00.000Z' },
    ];
    const entries = calendarEntries(items, '2026-12-07', '2026-12-13', TZ);
    assert.deepEqual(
      entries.map((e) => `${e.item.title}:${e.kind}:${e.start}${e.ghost ? '*' : ''}${e.done ? '✓' : ''}`),
      [
        'Water the plants:due:2026-12-08',
        'Buy milk:due:2026-12-09',
        'Old task:due:2026-12-09✓',
        'Water the plants:due:2026-12-11*',
        'Ski trip:event:2026-12-12',
        'Internship deadline:deadline:2026-12-12',
        'Lecture:event:2026-12-07T10:15',
        'Write outline:block:2026-12-08T13:00',
        'Dentist:event:2026-12-10T08:30',
        'Essay:due:2026-12-11T14:00',
      ],
    );
    assert.equal(entries.find((e) => e.item.title === 'Essay')?.end, '2026-12-11T14:30');
  });

  it('places overlapping entries side by side', () => {
    const at = (title: string, start: string, end: string) => one(make({ type: 'event', title, start, end }), start.slice(0, 10));
    const placed = layoutDay(
      [
        at('A', '2026-12-07T10:00', '2026-12-07T12:00'),
        at('B', '2026-12-07T11:00', '2026-12-07T12:00'),
        at('C', '2026-12-07T12:00', '2026-12-07T13:00'),
        one(make({ type: 'event', title: 'Night', start: '2026-12-06T22:00', end: '2026-12-07T02:00' }), '2026-12-07'),
      ],
      '2026-12-07',
    );
    assert.deepEqual(
      placed.map((p) => [p.entry.item.title, p.top, p.bottom, p.col, p.cols]),
      [
        ['Night', 0, 120, 0, 1],
        ['A', 600, 720, 0, 2],
        ['B', 660, 720, 1, 2],
        ['C', 720, 780, 0, 1],
      ],
    );
  });

  it('lays out week and month grids from Monday', () => {
    assert.deepEqual(viewDays('week', '2026-12-09', startOfWeek), [
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    const month = viewDays('month', '2026-12-15', startOfWeek);
    assert.equal(month.length, 35);
    assert.deepEqual([month[0], month[34]], ['2026-11-30', '2027-01-03']);
  });
});

describe('drag and drop', () => {
  it('moves timed and all-day events', () => {
    assert.deepEqual(moveEntry(one(dentist, '2026-12-10'), { date: '2026-12-09', minutes: 14 * 60 }, TZ)?.patch, {
      start: '2026-12-09T14:00',
      end: '2026-12-09T14:45',
    });
    assert.deepEqual(moveEntry(one(dentist, '2026-12-10'), { date: '2026-12-11', minutes: null }, TZ)?.patch, {
      start: '2026-12-11',
      end: '2026-12-11',
    });
    assert.deepEqual(moveEntry(one(dentist, '2026-12-10'), { date: '2026-12-17', minutes: null, keepTime: true }, TZ)?.patch, {
      start: '2026-12-17T08:30',
      end: '2026-12-17T09:15',
    });
    assert.deepEqual(moveEntry(one(trip, '2026-12-12'), { date: '2026-12-20', minutes: null }, TZ)?.patch, { start: '2026-12-20', end: '2026-12-22' });
    assert.equal(moveEntry(one(dentist, '2026-12-10'), { date: '2026-12-10', minutes: 8 * 60 + 30 }, TZ), null);
  });

  it('moves one occurrence of a series, or the whole series', () => {
    const monday = one(lecture, '2026-12-14');
    const single = moveEntry(monday, { date: '2026-12-15', minutes: 10 * 60 + 15 }, TZ, 'one')!;
    assert.deepEqual(single.patch, { exdates: ['2026-12-14T10:15'] });
    assert.deepEqual([single.create?.title, single.create?.start, single.create?.end], ['Lecture', '2026-12-15T10:15', '2026-12-15T12:00']);

    const all = moveEntry(monday, { date: '2026-12-15', minutes: 12 * 60 + 15 }, TZ, 'all')!;
    assert.deepEqual(all.patch, {
      start: '2026-12-08T12:15',
      end: '2026-12-08T14:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20261219',
      exdates: [],
    });

    // A monthly series dragged across a month boundary follows the new day.
    const rent = make({ type: 'event', title: 'Rent', start: '2026-01-28T09:00', end: '2026-01-28T09:30', rrule: 'FREQ=MONTHLY;BYMONTHDAY=28' });
    assert.equal(moveEntry(one(rent, '2026-01-28'), { date: '2026-02-02', minutes: 9 * 60 }, TZ, 'all')?.patch.rrule, 'FREQ=MONTHLY;BYMONTHDAY=2');
    // A pattern that can't be moved as a rule is left as it is.
    const twice = make({ type: 'event', title: 'Twice', start: '2026-12-01T09:00', end: '2026-12-01T09:30', rrule: 'FREQ=MONTHLY;BYMONTHDAY=1,15' });
    assert.equal(moveEntry(one(twice, '2026-12-01'), { date: '2026-11-30', minutes: 9 * 60 }, TZ, 'all'), null);
  });

  it('postpones one occurrence of a recurring task without moving the pattern', () => {
    const weekly = make({ type: 'task', title: 'Weekly', due: '2026-12-07', rrule: 'FREQ=WEEKLY' });
    assert.deepEqual(moveEntry(one(weekly, '2026-12-07'), { date: '2026-12-08', minutes: null }, TZ)?.patch, {
      due: '2026-12-08',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
    });
    const ghost = calendarEntries([water], '2026-12-11', '2026-12-11', TZ)[0];
    assert.ok(ghost.ghost);
    assert.equal(moveEntry(ghost, { date: '2026-12-12', minutes: null }, TZ), null);
  });

  it('moves a time block, or turns it back into a due date', () => {
    const block = one(outline, '2026-12-08');
    assert.deepEqual(moveEntry(block, { date: '2026-12-09', minutes: 15 * 60 }, TZ)?.patch, { start: '2026-12-09T15:00', end: '2026-12-09T16:30' });
    assert.deepEqual(moveEntry(block, { date: '2026-12-10', minutes: null }, TZ)?.patch, { start: null, end: null, due: '2026-12-10' });
  });

  it('resizes from the bottom edge, never below 15 minutes', () => {
    assert.deepEqual(resizeEntry(one(dentist, '2026-12-10'), '2026-12-10', 600, TZ)?.patch, { end: '2026-12-10T10:00' });
    assert.deepEqual(resizeEntry(one(dentist, '2026-12-10'), '2026-12-10', 480, TZ)?.patch, { end: '2026-12-10T08:45' });
    assert.deepEqual(resizeEntry(one(lecture, '2026-12-14'), '2026-12-14', 13 * 60, TZ)?.patch, { end: '2026-12-07T13:00' });
  });

  it('reserves time for a task dropped on the grid', () => {
    const read = make({ type: 'task', title: 'Read chapter' });
    assert.deepEqual(scheduleTask(read, { date: '2026-12-09', minutes: 600 }, TZ), { start: '2026-12-09T10:00', end: '2026-12-09T11:00' });
    assert.deepEqual(scheduleTask(read, { date: '2026-12-09', minutes: null }, TZ), { due: '2026-12-09' });
    const essay = make({ type: 'task', title: 'Essay', due: '2026-12-11T14:00' });
    assert.deepEqual(scheduleTask(essay, { date: '2026-12-10', minutes: null }, TZ), { due: '2026-12-10T14:00' });
  });

  it('offers overdue, due and undated tasks for time blocking', () => {
    const tasks = [
      make({ type: 'task', title: 'Read chapter' }),
      make({ type: 'task', title: 'Essay', due: '2026-12-11T14:00' }),
      make({ type: 'task', title: 'Return books', due: '2026-12-04' }),
      make({ type: 'task', title: 'Later', due: '2026-12-20' }),
      make({ type: 'task', title: 'Done', status: 'done' }),
      make({ type: 'task', title: 'Waiting', status: 'waiting' }),
      make({ type: 'task', title: 'Inbox thing', inbox: true }),
      outline,
    ];
    assert.deepEqual(
      tasksToSchedule(tasks, '2026-12-07', '2026-12-13').map((t) => t.title),
      ['Return books', 'Essay', 'Read chapter'],
    );
  });
});

describe('recurrence in words', () => {
  it('describes rules in English and Finnish', () => {
    const cases: [string, string, string, string?][] = [
      ['FREQ=WEEKLY;BYDAY=TU,TH', 'Every week on Tuesday and Thursday', 'Joka viikko tiistaisin ja torstaisin'],
      ['FREQ=WEEKLY', 'Every week on Monday', 'Joka viikko maanantaisin', '2026-12-07'],
      ['FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', 'Every 2 weeks on Monday', 'Joka 2. viikko maanantaisin'],
      ['FREQ=DAILY;INTERVAL=3', 'Every 3 days', 'Joka 3. päivä'],
      ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'Every weekday', 'Arkipäivisin'],
      ['FREQ=MONTHLY;BYDAY=2TU', 'Every month on the second Tuesday', 'Joka kuukauden toinen tiistai'],
      ['FREQ=MONTHLY;BYDAY=-1FR', 'Every month on the last Friday', 'Joka kuukauden viimeinen perjantai'],
      ['FREQ=MONTHLY;BYMONTHDAY=15', 'Every month on day 15', 'Joka kuukauden 15. päivä'],
      ['FREQ=MONTHLY;BYMONTHDAY=-1', 'Every month on the last day', 'Joka kuukauden viimeinen päivä'],
      ['FREQ=MONTHLY;BYMONTHDAY=-2', 'Every month on the second to last day', 'Joka kuukauden toiseksi viimeinen päivä'],
      ['FREQ=MONTHLY;BYDAY=-3MO', 'Every month on the third to last Monday', 'Joka kuukauden kolmanneksi viimeinen maanantai'],
      ['FREQ=YEARLY;BYMONTHDAY=1', 'Every year (custom)', 'Joka vuosi (oma sääntö)', '2026-01-01'],
      ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'Every month on the last weekday', 'Joka kuukauden viimeinen arkipäivä'],
      ['FREQ=YEARLY', 'Every year on 24.12.', 'Joka vuosi 24.12.', '2026-12-24'],
      ['FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'Every year on the last Sunday of March', 'Joka vuosi maaliskuun viimeinen sunnuntai'],
      ['FREQ=WEEKLY;BYDAY=MO;UNTIL=20261218', 'Every week on Monday, until 18.12.2026', 'Joka viikko maanantaisin, 18.12.2026 asti'],
      ['FREQ=DAILY;COUNT=5', 'Every day, 5 times', 'Joka päivä, 5 kertaa'],
    ];
    for (const [rule, en, fi, start] of cases) {
      assert.equal(describeRRule(rule, 'en', start), en);
      assert.equal(describeRRule(rule, 'fi', start), fi);
    }
  });

  it('offers presets that fit the start date', () => {
    assert.deepEqual(
      recurrencePresets('2026-12-08', 'en').map((p) => p.value),
      [
        'FREQ=DAILY',
        'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
        'FREQ=WEEKLY;BYDAY=TU',
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU',
        'FREQ=MONTHLY;BYMONTHDAY=8',
        'FREQ=MONTHLY;BYDAY=2TU',
        'FREQ=YEARLY',
      ],
    );
    assert.equal(recurrencePresets('2026-12-29', 'fi')[5].label, 'Joka kuukauden viimeinen tiistai');
  });

  it('separates the pattern from its end date', () => {
    assert.deepEqual(splitEnd('FREQ=WEEKLY;BYDAY=MO;UNTIL=20261218'), { base: 'FREQ=WEEKLY;BYDAY=MO', until: '2026-12-18', count: null });
    assert.equal(withEnd('FREQ=WEEKLY;BYDAY=MO', '2027-01-31'), 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20270131');
    assert.equal(withEnd('FREQ=DAILY', null, 3), 'FREQ=DAILY;COUNT=3');
  });
});

describe('reminder labels', () => {
  it('reads naturally for timed and all-day items', () => {
    assert.equal(reminderLabel(15, false, 'en'), '15 min before');
    assert.equal(reminderLabel(60, false, 'fi'), '1 t ennen');
    assert.equal(reminderLabel(0, false, 'fi'), 'Ajankohtana');
    assert.equal(reminderLabel(2880, false, 'en'), '2 days before');
    assert.equal(reminderLabel(1440, true, 'fi'), 'Edellisenä päivänä klo 9.00');
    assert.equal(reminderLabel(0, true, 'en'), 'On the day at 9:00');
    assert.equal(reminderLabel(10080, true, 'en'), '1 week before at 9:00');
  });
});
