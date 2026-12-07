import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Item } from '../../src/core/types.ts';
import type { CalEntry } from '../../src/web/lib/calendar.ts';
import { dayGlance, durationText, firstEvent, partOfDay } from '../../src/web/lib/glance.ts';

const TODAY = '2026-12-07';
const entry = (title: string, start: string, end: string, kind: CalEntry['kind'] = 'event'): CalEntry => ({
  uid: title,
  item: { title } as Item,
  kind,
  start,
  end,
  allDay: start.length === 10,
  key: start,
  recurring: false,
  ghost: false,
  done: false,
});

const DAY = [
  entry('Ski trip', '2026-12-07', '2026-12-07'),
  entry('Lecture', '2026-12-07T10:15', '2026-12-07T12:00'),
  entry('Focus block', '2026-12-07T08:00', '2026-12-07T10:00', 'block'),
  entry('Report due', '2026-12-07T16:00', '2026-12-07T16:00', 'due'),
  entry('Exercise session', '2026-12-07T14:15', '2026-12-07T16:00'),
  entry('Sauna', '2026-12-07T19:00', '2026-12-07T21:00'),
];
const titles = (g: ReturnType<typeof dayGlance>) => [g.now?.item.title ?? null, g.next?.item.title ?? null, g.freeMinutes, g.count, g.remaining, g.lastEnd];

describe('the day at a glance', () => {
  it('tells the free time until the first event; blocks and deadlines do not count', () => {
    assert.deepEqual(titles(dayGlance(DAY, TODAY, '2026-12-07T07:20')), [null, 'Lecture', 175, 4, 3, '2026-12-07T21:00']);
  });

  it('tells what is on now and what comes next', () => {
    assert.deepEqual(titles(dayGlance(DAY, TODAY, '2026-12-07T11:00')), ['Lecture', 'Exercise session', null, 4, 3, '2026-12-07T21:00']);
    assert.deepEqual(titles(dayGlance(DAY, TODAY, '2026-12-07T13:50')), [null, 'Exercise session', 25, 4, 2, '2026-12-07T21:00']);
    assert.deepEqual(titles(dayGlance(DAY, TODAY, '2026-12-07T21:30')), [null, null, null, 4, 0, '2026-12-07T21:00']);
  });

  it('handles an empty day and an event that started yesterday', () => {
    assert.deepEqual(titles(dayGlance([], TODAY, '2026-12-07T07:20')), [null, null, null, 0, 0, null]);
    const night = [entry('Night shift', '2026-12-06T22:00', '2026-12-07T06:00')];
    assert.deepEqual(titles(dayGlance(night, TODAY, '2026-12-07T05:00')), ['Night shift', null, null, 1, 1, '2026-12-07T06:00']);
  });

  it('finds the first event of a day (for the evening preview of tomorrow)', () => {
    const tomorrow = [
      entry('Seminar', '2026-12-08T12:00', '2026-12-08T13:00'),
      entry('Morning lecture', '2026-12-08T08:15', '2026-12-08T10:00'),
      entry('Holiday trip', '2026-12-08', '2026-12-10'),
      entry('Early block', '2026-12-08T07:00', '2026-12-08T08:00', 'block'),
    ];
    assert.equal(firstEvent(tomorrow, '2026-12-08')?.item.title, 'Morning lecture');
    assert.equal(firstEvent(tomorrow.slice(2), '2026-12-09')?.item.title, 'Holiday trip');
    assert.equal(firstEvent(DAY, '2026-12-08'), null);
  });

  it('formats durations and the part of the day', () => {
    assert.deepEqual([durationText(175, 'en'), durationText(175, 'fi'), durationText(45, 'en'), durationText(120, 'fi')], ['2 h 55 min', '2 t 55 min', '45 min', '2 t']);
    assert.deepEqual(['03:59', '04:00', '10:59', '11:00', '17:59', '18:00'].map((t) => partOfDay(`${TODAY}T${t}`)), [
      'evening',
      'morning',
      'morning',
      'afternoon',
      'afternoon',
      'evening',
    ]);
  });
});
