import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildItem } from '../../src/core/items.ts';
import { lastTouched, weeklyReview } from '../../src/core/review.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';

const TODAY = '2026-12-13'; // Sunday
const TZ = 'Europe/Helsinki';
const NOW = '2026-12-13T10:00:00.000Z';
let n = 0;
const make = (input: ItemInput & { parentId?: string }, at = NOW): Item => ({
  ...buildItem(input, `01kh${String(n++).padStart(22, '0')}`, at),
  parentId: input.parentId ?? null,
});
const daysAgo = (days: number): string => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
const titles = (items: Item[]) => items.map((i) => i.title);

describe('weekly review', () => {
  const thesis = make({ type: 'project', title: 'Thesis', status: 'active' });
  const garden = make({ type: 'project', title: 'Garden', status: 'paused' });
  const moving = make({ type: 'project', title: 'Moving', status: 'active', due: '2026-12-20' });
  const items = [
    thesis,
    garden,
    moving,
    make({ type: 'note', title: 'Idea in the inbox', inbox: true }),
    make({ type: 'task', title: 'Overdue essay', due: '2026-12-10', parentId: thesis.id }),
    make({ type: 'task', title: 'Old idea', createdAt: daysAgo(30) }, daysAgo(30)),
    make({ type: 'task', title: 'Waiting for Liisa', status: 'waiting', createdAt: daysAgo(8) }, daysAgo(8)),
    make({ type: 'task', title: 'Waiting since yesterday', status: 'waiting', createdAt: daysAgo(1) }, daysAgo(1)),
    make({ type: 'task', title: 'Old but reviewed', props: { reviewed: '2026-12-10' }, createdAt: daysAgo(30) }, daysAgo(30)),
    make({ type: 'task', title: 'Old with a due date', due: '2027-03-01', createdAt: daysAgo(30) }, daysAgo(30)),
    make({ type: 'task', title: 'Seeds', parentId: garden.id, createdAt: daysAgo(60) }, daysAgo(60)),
    make({ type: 'task', title: 'Book the van', due: '2026-12-18', parentId: moving.id }),
    make({ type: 'task', title: 'Far away', due: '2027-01-30' }),
    make({ type: 'task', title: 'Finished Tuesday', status: 'done', completedAt: '2026-12-08T12:00:00.000Z' }),
    make({ type: 'task', title: 'Finished last month', status: 'done', completedAt: '2026-11-08T12:00:00.000Z' }),
    make({ type: 'task', title: 'Dropped Wednesday', status: 'cancelled', completedAt: '2026-12-09T12:00:00.000Z' }),
    make({ type: 'task', title: 'Water plants', due: '2026-12-20', rrule: 'FREQ=WEEKLY', props: { doneDates: ['2026-12-13'] } }),
    make({ type: 'event', title: 'Dentist', start: '2026-12-15T08:30', end: '2026-12-15T09:15' }),
    make({ type: 'event', title: 'Gym', start: '2026-12-15T17:00', end: '2026-12-15T18:00', rrule: 'FREQ=WEEKLY' }),
    make({ type: 'event', title: 'Last week', start: '2026-12-09', end: '2026-12-09' }),
    make({ type: 'journal', title: '', start: '2026-12-12', body: 'Good day.' }),
    make({ type: 'journal', title: '', start: '2026-12-11', body: '' }),
    make({ type: 'journal', title: '', start: '2026-12-01', body: 'Too old.' }),
  ];
  const review = weeklyReview({ items, today: TODAY, tz: TZ, nowLocal: '2026-12-13T12:00' });

  it('looks back seven days, today included', () => {
    assert.deepEqual([review.from, review.to], ['2026-12-07', '2026-12-13']);
  });

  it('collects what needs a decision', () => {
    assert.deepEqual(titles(review.inbox), ['Idea in the inbox']);
    assert.deepEqual(titles(review.overdue), ['Overdue essay']);
    assert.deepEqual(titles(review.stale), ['Old idea', 'Waiting for Liisa']);
  });

  it('flags active projects without an open task, but not paused ones', () => {
    assert.deepEqual(titles(review.stuckProjects), []);
    const empty = make({ type: 'project', title: 'Empty project', status: 'active' });
    const again = weeklyReview({ items: [...items, empty], today: TODAY, tz: TZ });
    assert.deepEqual(titles(again.stuckProjects), ['Empty project']);
  });

  it('lists the next two weeks: deadlines and one-off events', () => {
    assert.deepEqual(
      review.comingUp.map((c) => `${c.date} ${c.kind} ${c.item.title}`),
      ['2026-12-15 event Dentist', '2026-12-18 due Book the van', '2026-12-20 due Moving', '2026-12-20 due Water plants'],
    );
  });

  it('shows what got done and written this week', () => {
    assert.deepEqual(titles(review.done), ['Water plants', 'Finished Tuesday']);
    assert.deepEqual(review.journal.map((j) => j.start), ['2026-12-12']);
  });

  it('uses the stale threshold from the settings', () => {
    const strict = weeklyReview({ items, today: TODAY, tz: TZ, staleDays: 1 });
    assert.deepEqual(titles(strict.stale), ['Old idea', 'Waiting for Liisa', 'Old but reviewed', 'Waiting since yesterday']);
  });

  it('counts a review as a touch', () => {
    const old = items.find((i) => i.title === 'Old but reviewed')!;
    assert.equal(lastTouched(old, TZ), '2026-12-10');
  });
});
