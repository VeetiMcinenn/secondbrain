import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildItem } from '../../src/core/items.ts';
import { credits, currentPeriod, eventKind, periodOverview, periodProgress, upcomingExams } from '../../src/core/study.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';

const TODAY = '2026-12-07'; // Monday of ISO week 50
let n = 0;
const make = (input: ItemInput & { parentId?: string }): Item => ({
  ...buildItem(input, `01km${String(n++).padStart(22, '0')}`, '2026-11-01T10:00:00.000Z'),
  parentId: input.parentId ?? null,
});

const p1 = make({ type: 'period', title: 'Period I', start: '2026-09-01', end: '2026-10-23' });
const p2 = make({ type: 'period', title: 'Period II', start: '2026-10-26', end: '2026-12-18' });
const p3 = make({ type: 'period', title: 'Period III', start: '2027-01-11', end: '2027-03-05' });
const dsa = make({ type: 'course', title: 'Data Structures', parentId: p2.id, props: { code: 'CS-210', credits: 5 } });
const ux = make({ type: 'course', title: 'Käyttöliittymät', parentId: p2.id, status: 'planned', props: { credits: '2,5' } });
const db = make({ type: 'course', title: 'Databases', parentId: p1.id, status: 'done', props: { credits: 5, grade: '4' } });
const items = [
  p1, p2, p3, dsa, ux, db,
  make({ type: 'task', title: 'Set 5', parentId: dsa.id, due: '2026-11-30', status: 'done' }),
  make({ type: 'task', title: 'Set 6', parentId: dsa.id, due: '2026-12-07T23:59' }),
  make({ type: 'task', title: 'Set 7', parentId: dsa.id, due: '2026-12-17' }),
  make({ type: 'task', title: 'Late report', parentId: dsa.id, due: '2026-12-01' }),
  make({ type: 'task', title: 'Dropped', parentId: dsa.id, due: '2026-12-08', status: 'cancelled' }),
  make({ type: 'event', title: 'Lecture', parentId: dsa.id, start: '2026-10-26T10:15', end: '2026-10-26T12:00', rrule: 'FREQ=WEEKLY', props: { kind: 'lecture' } }),
  make({ type: 'event', title: 'DSA exam', parentId: dsa.id, start: '2026-12-22T09:00', end: '2026-12-22T12:00', props: { kind: 'exam' } }),
  make({ type: 'event', title: 'Old midterm', parentId: dsa.id, start: '2026-11-10T09:00', end: '2026-11-10T11:00', props: { kind: 'exam' } }),
  make({ type: 'task', title: 'Prototype', parentId: ux.id, due: '2026-12-12' }),
];

describe('study periods', () => {
  it('finds the current period, else the next, else the last', () => {
    assert.equal(currentPeriod(items, TODAY)?.title, 'Period II');
    assert.equal(currentPeriod(items, '2026-12-28')?.title, 'Period III');
    assert.equal(currentPeriod(items, '2027-06-01')?.title, 'Period III');
    assert.equal(currentPeriod([], TODAY), null);
  });

  it('reports progress in weeks and days', () => {
    assert.deepEqual(periodProgress(p2, TODAY), { state: 'during', week: 7, weeks: 8, daysLeft: 11, fraction: 43 / 54 });
    assert.deepEqual(periodProgress(p3, TODAY), { state: 'before', week: 0, weeks: 8, daysLeft: 35, fraction: 0 });
    assert.equal(periodProgress(p1, TODAY).state, 'after');
  });

  it('reads credits and event kinds', () => {
    assert.equal(credits(ux), 2.5);
    assert.equal(credits(p1), 0);
    assert.equal(eventKind(items.find((i) => i.title === 'Lecture')!), 'lecture');
    assert.equal(eventKind(p1), null);
  });

  it('summarises each course of a period', () => {
    const o = periodOverview(p2, items, TODAY);
    assert.deepEqual(o.courses.map((c) => c.course.title), ['Data Structures', 'Käyttöliittymät']);
    const d = o.courses[0];
    assert.deepEqual([d.done, d.total], [1, 4]);
    assert.deepEqual(d.open.map((t) => t.title), ['Late report', 'Set 6', 'Set 7']);
    assert.deepEqual(d.overdue.map((t) => t.title), ['Late report']);
    assert.equal(d.next?.title, 'Set 6');
    assert.deepEqual(d.exams.map((e) => e.title), ['DSA exam']);
    assert.deepEqual(d.timetable.map((e) => e.title), ['Lecture']);
    assert.deepEqual(o.credits, { total: 7.5, done: 0 });
  });

  it('lists deadlines and exams by ISO week, exams after the period included', () => {
    const o = periodOverview(p2, items, TODAY);
    assert.deepEqual(
      o.timeline.map((w) => [w.week, w.monday, w.entries.map((e) => `${e.date} ${e.kind} ${e.item.title}`)]),
      [
        [50, '2026-12-07', ['2026-12-07 deadline Set 6', '2026-12-12 deadline Prototype']],
        [51, '2026-12-14', ['2026-12-17 deadline Set 7']],
        [52, '2026-12-21', ['2026-12-22 exam DSA exam']],
      ],
    );
    const past = periodOverview(p1, items, TODAY);
    assert.deepEqual(past.credits, { total: 5, done: 5 });
    assert.equal(past.progress.state, 'after');
  });

  it('counts down to exams', () => {
    assert.deepEqual(
      upcomingExams(items, TODAY, 21).map((x) => [x.exam.title, x.course?.title, x.inDays]),
      [['DSA exam', 'Data Structures', 15]],
    );
    assert.deepEqual(upcomingExams(items, TODAY, 14), []);
  });
});
