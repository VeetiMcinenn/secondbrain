import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Trip } from '../../src/core/commute.ts';
import type { Item } from '../../src/core/types.ts';
import type { CalEntry } from '../../src/web/lib/calendar.ts';
import { buildTimeline, layoutPrefs, moveSection, nextUp, parseLayout, resolveLayout, timedTaskIds, todayTasks, type TimelineRow } from '../../src/web/lib/today.ts';

const DAY = '2026-12-09';
const entry = (title: string, start: string, end: string, kind: CalEntry['kind'] = 'event', over: Partial<CalEntry> = {}): CalEntry => ({
  uid: title,
  item: { id: title, title } as Item,
  kind,
  start,
  end,
  allDay: start.length === 10,
  key: start,
  recurring: false,
  ghost: false,
  done: false,
  ...over,
});
const at = (hhmm: string) => `${DAY}T${hhmm}`;
const trip = (to: string, start: string, end: string, over: Partial<Trip> = {}): Trip =>
  ({
    kind: 'out',
    from: null,
    to: { name: to },
    arriveBy: null,
    notBefore: null,
    next: null,
    prev: null,
    itinerary: { start: at(start), end: at(end), minutes: 0, walkMeters: 0, transfers: 0, legs: [] },
    lateBy: 0,
    past: false,
    error: null,
    stale: false,
    ...over,
  }) as Trip;

const label = (r: TimelineRow): string =>
  r.kind === 'entry' ? r.entry.item.title : r.kind === 'trip' ? `trip ${r.trip.to?.name}` : `free ${r.start.slice(11)}–${r.end.slice(11)}`;

describe('today timeline', () => {
  const entries = [
    entry('Ski trip', DAY, DAY),
    entry('Morning run', at('07:00'), at('08:00')),
    entry('Lecture', at('12:15'), at('14:00')),
    entry('Cover letter', at('13:00'), at('14:30'), 'block'),
    entry('Report due', at('16:00'), at('16:30'), 'due'),
    entry('Sauna', at('19:00'), at('21:00')),
    entry('Tomorrow thing', '2026-12-10T09:00', '2026-12-10T10:00'),
  ];

  it('puts events, reserved time, trips and free time in one list (a task due at a time stays in the task list)', () => {
    const tl = buildTimeline({ entries, trips: [trip('Porthania', '11:55', '12:08'), trip('Home', '14:35', '15:00', { kind: 'back' })], date: DAY, nowLocal: at('09:30') });
    assert.deepEqual(tl.allDay.map((e) => e.item.title), ['Ski trip']);
    assert.deepEqual(tl.rows.map(label), [
      'Morning run',
      'free 09:30–11:55',
      'trip Porthania',
      'Lecture',
      'Cover letter',
      'trip Home',
      'free 15:00–19:00',
      'Sauna',
    ]);
    assert.equal(tl.earlier, 1, 'the run is over');
    const free = tl.rows[1];
    assert.ok(free.kind === 'free' && free.now && free.minutes === 145);
    assert.equal(tl.nowIndex, null, 'free time starting now already shows the present');
    assert.equal(tl.ahead, true);
  });

  it('marks clashes between events and reserved time', () => {
    const tl = buildTimeline({ entries, date: DAY, nowLocal: at('09:00') });
    const clashes = (title: string) => {
      const row = tl.rows.find((r) => r.kind === 'entry' && r.entry.item.title === title);
      return row?.kind === 'entry' ? row.clashes.map((c) => c.item.title) : null;
    };
    assert.deepEqual(clashes('Lecture'), ['Cover letter']);
    assert.deepEqual(clashes('Cover letter'), ['Lecture']);
    assert.equal(clashes('Report due'), null, 'not on the timeline');
    assert.deepEqual(clashes('Sauna'), []);
  });

  it("shows what is on now and keeps an open task's reserved time in view after it", () => {
    const tl = buildTimeline({ entries, date: DAY, nowLocal: at('17:00') });
    const block = tl.rows.find((r) => r.kind === 'entry' && r.entry.item.title === 'Cover letter')!;
    assert.equal(block.past, false, 'the task is still open, so not folded away');
    assert.equal(tl.earlier, 2, 'run and lecture are over');
    const late = buildTimeline({ entries, trips: [trip('Home', '14:35', '15:00', { kind: 'back' })], date: DAY, nowLocal: at('17:00') });
    assert.equal(late.earlier, 3, 'a trip that is over folds too, even after the open reserved time');
    assert.equal(tl.nowIndex, null, 'free time from now on shows the present');

    const evening = buildTimeline({ entries, date: DAY, nowLocal: at('18:30') });
    assert.ok(!evening.rows.some((r) => r.kind === 'free'), 'half an hour is not worth a row');
    const next = evening.rows[evening.nowIndex!];
    assert.ok(next.kind === 'entry' && next.entry.item.title === 'Sauna', 'the now line sits before what comes next');

    const during = buildTimeline({ entries, date: DAY, nowLocal: at('12:30') });
    const lecture = during.rows.find((r) => r.kind === 'entry' && r.entry.item.title === 'Lecture')!;
    assert.equal(lecture.now, true);
    assert.equal(during.nowIndex, null);
  });

  it('knows when the day is over', () => {
    const tl = buildTimeline({ entries: entries.map((e) => (e.kind === 'due' || e.kind === 'block' ? { ...e, done: true } : e)), date: DAY, nowLocal: at('22:00') });
    assert.equal(tl.ahead, false);
    assert.equal(tl.earlier, tl.rows.length);
    assert.ok(!tl.rows.some((r) => r.kind === 'free'));
  });

  it("previews another day without free time, leaving out later repeats and past trips", () => {
    const ghost = entry('Weekly review', '2026-12-10T18:00', '2026-12-10T18:30', 'block', { ghost: true });
    const tl = buildTimeline({
      entries: [...entries, ghost],
      trips: [trip('Gone', '08:00', '08:10', { past: true })],
      date: '2026-12-10',
      nowLocal: '2026-12-10T00:00',
      free: false,
    });
    assert.deepEqual(tl.rows.map(label), ['Tomorrow thing']);
  });

  it('sums up what comes next for the top line', () => {
    const trips = [trip('Porthania', '11:55', '12:08')];
    const morning = nextUp(buildTimeline({ entries, trips, date: DAY, nowLocal: at('09:30') }), at('09:30'));
    assert.ok(morning && morning.kind === 'leave' && morning.freeMinutes === 145, 'leave for the lecture first');
    const lecture = nextUp(buildTimeline({ entries, trips, date: DAY, nowLocal: at('12:30') }), at('12:30'));
    assert.ok(lecture && lecture.kind === 'now' && lecture.row.kind === 'entry' && lecture.row.entry.item.title === 'Lecture');
    const evening = nextUp(buildTimeline({ entries, date: DAY, nowLocal: at('17:00') }), at('17:00'));
    assert.ok(evening && evening.kind === 'event' && evening.row.kind === 'entry' && evening.row.entry.item.title === 'Sauna');
    assert.equal(nextUp(buildTimeline({ entries, date: DAY, nowLocal: at('22:00') }), at('22:00')), null);
  });

  it('counts free time in the home time zone (DST day in New York)', () => {
    const tz = 'America/New_York';
    const early = [entry('Gym', '2026-03-08T05:00', '2026-03-08T06:00')];
    const tl = buildTimeline({ entries: early, date: '2026-03-08', nowLocal: '2026-03-08T01:00', tz });
    const free = tl.rows.find((r) => r.kind === 'free');
    assert.equal(free?.kind === 'free' ? free.minutes : null, 180);
    const up = nextUp(tl, '2026-03-08T01:00', tz);
    assert.ok(up && up.kind === 'event' && up.freeMinutes === 180);
  });

  it('a trip without a plan still sits at its time window', () => {
    const t = trip('Exactum', '00:00', '00:00', { itinerary: null, notBefore: at('14:00'), arriveBy: at('14:10') });
    const tl = buildTimeline({ entries: [], trips: [t], date: DAY, nowLocal: at('08:00'), free: false });
    assert.equal(tl.rows[0].start, at('14:00'));
  });
});

describe('today tasks', () => {
  const task = (id: string) => ({ id, title: id }) as Item;
  it('is one list: overdue first, timeline tasks left out unless overdue', () => {
    const plan = { overdue: [task('late'), task('late-timed')], dueToday: [task('a'), task('timed')], scheduledToday: [task('b'), task('a')] };
    const list = todayTasks(plan, new Set(['timed', 'late-timed']));
    assert.deepEqual(list.map((t) => t.id), ['late', 'late-timed', 'a', 'b']);
  });

  it('finds the tasks the timeline shows', () => {
    const ids = timedTaskIds(
      [
        entry('block', at('10:00'), at('11:00'), 'block'),
        entry('due-at', at('16:00'), at('16:30'), 'due'),
        entry('due-day', DAY, DAY, 'due'),
        entry('repeat', at('18:00'), at('18:30'), 'due', { ghost: true }),
        entry('event', at('12:00'), at('13:00')),
        entry('other-day', '2026-12-10T10:00', '2026-12-10T11:00', 'block'),
      ],
      DAY,
    );
    assert.deepEqual([...ids], ['block'], 'a task due at a time stays in the list');
  });
});

describe('today layout', () => {
  const sections = [{ key: 'timeline' }, { key: 'tasks' }, { key: 'recent', defaultHidden: true }];
  const chips = [{ key: 'chip:weather' }, { key: 'chip:inbox' }];

  it('starts from the defaults', () => {
    const l = resolveLayout(null, sections, chips);
    assert.deepEqual(l.order, ['timeline', 'tasks', 'recent']);
    assert.deepEqual([...l.visible].sort(), ['chip:inbox', 'chip:weather', 'tasks', 'timeline']);
  });

  it('round-trips what the user chose, and gives new parts their default', () => {
    const chosen = { order: ['tasks', 'recent', 'timeline'], visible: new Set(['tasks', 'recent', 'chip:inbox']) };
    const prefs = layoutPrefs(chosen, [...sections, ...chips]);
    const stored = parseLayout(JSON.stringify(prefs));
    const later = resolveLayout(stored, [...sections, { key: 'focus' }, { key: 'stats', defaultHidden: true }], [...chips, { key: 'chip:new' }]);
    assert.deepEqual(later.order, ['tasks', 'recent', 'timeline', 'focus', 'stats']);
    assert.deepEqual([...later.visible].sort(), ['chip:inbox', 'chip:new', 'focus', 'recent', 'tasks']);
  });

  it('ignores unreadable or unknown stored values', () => {
    assert.equal(parseLayout('{nope'), null);
    assert.equal(parseLayout(null), null);
    const l = resolveLayout(parseLayout(JSON.stringify({ order: ['gone', 'tasks', 'tasks', 3], hidden: 'x' })), sections);
    assert.deepEqual(l.order, ['tasks', 'timeline', 'recent']);
    assert.ok(l.visible.has('timeline'));
  });

  it('moves sections within bounds', () => {
    assert.deepEqual(moveSection(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
    assert.deepEqual(moveSection(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
    assert.deepEqual(moveSection(['a', 'b', 'c'], 'x', 1), ['a', 'b', 'c']);
  });
});
