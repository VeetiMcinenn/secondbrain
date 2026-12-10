import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDateInput, parseTaskInput, parseTime } from '../../src/core/dateinput.ts';
import { buildItem } from '../../src/core/items.ts';
import { compareTasks, descendants, isOverdue, isSubtask, planForDay, priorityLabel, progress } from '../../src/core/tasks.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';

const TODAY = '2026-12-07'; // a Monday
const d = (text: string) => parseDateInput(text, TODAY);

describe('typing dates (fi/en)', () => {
  it('understands relative words in both languages', () => {
    assert.deepEqual(d('tänään'), { date: '2026-12-07', time: null });
    assert.deepEqual(d('Huomenna'), { date: '2026-12-08', time: null });
    assert.deepEqual(d('tomorrow'), { date: '2026-12-08', time: null });
    assert.deepEqual(d('eilen'), { date: '2026-12-06', time: null });
    assert.deepEqual(d('ylihuomenna'), { date: '2026-12-09', time: null });
  });

  it('understands weekdays as the next such day', () => {
    assert.equal(d('pe')?.date, '2026-12-11');
    assert.equal(d('friday')?.date, '2026-12-11');
    assert.equal(d('ma')?.date, '2026-12-14'); // today is Monday → next Monday
    assert.equal(d('ensi pe')?.date, '2026-12-18');
    assert.equal(d('next week')?.date, '2026-12-14');
    assert.equal(d('ensi viikko')?.date, '2026-12-14');
  });

  it('understands Finnish numeric dates and rolls past dates to next year', () => {
    assert.equal(d('15.12.')?.date, '2026-12-15');
    assert.equal(d('15.12')?.date, '2026-12-15');
    assert.equal(d('3.1.')?.date, '2027-01-03');
    assert.equal(d('15.12.2027')?.date, '2027-12-15');
    assert.equal(d('1.2.27')?.date, '2027-02-01');
    assert.equal(d('2026-12-24')?.date, '2026-12-24');
    assert.equal(d('31.2.'), null);
    // 29.2. without a year waits for the next leap year that hasn't passed.
    assert.equal(parseDateInput('29.2.', '2027-03-01')?.date, '2028-02-29');
    assert.equal(parseDateInput('29.2.', '2027-12-01')?.date, '2028-02-29');
    assert.equal(parseDateInput('29.2.', '2028-02-29')?.date, '2028-02-29');
    assert.equal(parseDateInput('29.2.', '2028-03-01')?.date, '2032-02-29');
    assert.equal(parseDateInput('29.2.2027', '2026-12-01'), null);
  });

  it('understands offsets', () => {
    assert.equal(d('+3')?.date, '2026-12-10');
    assert.equal(d('+2w')?.date, '2026-12-21');
    assert.equal(d('+2 vk')?.date, '2026-12-21');
    assert.equal(d('+1m')?.date, '2027-01-07');
    assert.equal(d('in 10 days')?.date, '2026-12-17');
  });

  it('reads times with period or colon, with or without klo', () => {
    assert.deepEqual(d('pe 14'), { date: '2026-12-11', time: '14:00' });
    assert.deepEqual(d('huomenna klo 9.30'), { date: '2026-12-08', time: '09:30' });
    assert.deepEqual(d('15.12. 16:45'), { date: '2026-12-15', time: '16:45' });
    assert.deepEqual(d('klo 18'), { date: '2026-12-07', time: '18:00' });
    assert.deepEqual(d('2026-12-24T18:00'), { date: '2026-12-24', time: '18:00' });
    assert.equal(parseTime('25'), null);
    assert.equal(d('banana'), null);
  });
});

describe('quick-add tasks', () => {
  it('takes date, tags and priority out of the title', () => {
    assert.deepEqual(parseTaskInput('Palauta essee @pe 14 #koulu !1', TODAY), {
      title: 'Palauta essee',
      tags: ['koulu'],
      priority: 3,
      due: '2026-12-11T14:00',
    });
  });

  it('keeps @ text that is not a date in the title', () => {
    assert.deepEqual(parseTaskInput('Email @matti about it', TODAY), {
      title: 'Email @matti about it',
      tags: [],
      priority: 0,
      due: null,
    });
  });
});

let n = 0;
const task = (input: ItemInput): Item => buildItem({ type: 'task', title: `T${n}`, ...input }, `01kc${String(n++).padStart(22, '0')}`, `2026-12-0${(n % 7) + 1}T08:00:00.000Z`);

describe('daily plan', () => {
  it('sorts tasks into overdue, today, scheduled and upcoming', () => {
    const overdue = task({ due: '2026-12-05' });
    const today = task({ due: '2026-12-07T23:59' });
    const scheduled = task({ start: '2026-12-07T13:00', end: '2026-12-07T14:00' });
    const soon = task({ due: '2026-12-10' });
    const later = task({ due: '2027-01-30' });
    const done = task({ due: '2026-12-01', status: 'done' });
    const note = buildItem({ type: 'note', title: 'not a task' }, '01kc9999999999999999999999', '2026-12-01T00:00:00.000Z');
    const plan = planForDay([overdue, today, scheduled, soon, later, done, note], TODAY);
    assert.deepEqual(plan.overdue, [overdue]);
    assert.deepEqual(plan.dueToday, [today]);
    assert.deepEqual(plan.scheduledToday, [scheduled]);
    assert.deepEqual(plan.upcoming, [soon]);
  });

  it('marks overdue by date, or by time for date-times', () => {
    assert.ok(isOverdue(task({ due: '2026-12-06' }), TODAY));
    assert.ok(!isOverdue(task({ due: '2026-12-07' }), TODAY));
    assert.ok(isOverdue(task({ due: '2026-12-07T10:00' }), TODAY, '2026-12-07T11:00'));
    assert.ok(!isOverdue(task({ due: '2026-12-06', status: 'done' }), TODAY));
  });

  it('orders by due date, then priority', () => {
    const a = task({ due: '2026-12-08', priority: 1 });
    const b = task({ due: '2026-12-08', priority: 3 });
    const c = task({ due: '2026-12-07' });
    const none = task({});
    assert.deepEqual([a, none, b, c].sort(compareTasks), [c, b, a, none]);
  });
});

describe('projects', () => {
  it('counts progress over all descendants, ignoring cancelled tasks', () => {
    const p = { id: 'p' } as Item;
    const t1 = { ...task({ status: 'done' }), parentId: 'p' };
    const t2 = { ...task({}), parentId: 'p' };
    const sub = { ...task({ status: 'done' }), parentId: t2.id };
    const cancelled = { ...task({ status: 'cancelled' }), parentId: 'p' };
    const all = [t1, t2, sub, cancelled];
    const childrenOf = (id: string) => all.filter((i) => i.parentId === id);
    const desc = descendants(p.id, childrenOf);
    assert.equal(desc.length, 4);
    assert.deepEqual(progress(desc), { done: 2, total: 3 });
    assert.equal(priorityLabel(3), 'P1');
    assert.equal(priorityLabel(0), '');
  });
});

describe('subtasks', () => {
  it('a task under another task is a subtask; under a project or course it is not', () => {
    const make = (over: Partial<Item>): Item => ({ id: 'x', type: 'task', title: 'x', parentId: null, deletedAt: null, ...over }) as Item;
    const items = new Map<string, Item>([
      ['cv', make({ id: 'cv', title: 'Update CV' })],
      ['proj', make({ id: 'proj', type: 'project', title: 'Internship' })],
      ['gone', make({ id: 'gone', deletedAt: '2026-12-01T10:00:00Z' })],
    ]);
    const get = (id: string | null) => (id ? items.get(id) : undefined);
    assert.equal(isSubtask(make({ parentId: 'cv' }), get), true);
    assert.equal(isSubtask(make({ parentId: 'proj' }), get), false);
    assert.equal(isSubtask(make({ parentId: null }), get), false);
    assert.equal(isSubtask(make({ parentId: 'missing' }), get), false);
    assert.equal(isSubtask(make({ parentId: 'gone' }), get), false, 'a trashed parent no longer hides it');
    assert.equal(isSubtask(make({ type: 'note', parentId: 'cv' }), get), false);
  });
});
