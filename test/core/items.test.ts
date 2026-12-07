import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyPatch, buildItem, ValidationError } from '../../src/core/items.ts';

const NOW = '2026-12-07T10:00:00.000Z';
const LATER = '2026-12-07T11:00:00.000Z';
const ID = '01kc0000000000000000000000';

describe('building items', () => {
  it('fills sensible defaults', () => {
    const note = buildItem({ title: '  Idea  ' }, ID, NOW);
    assert.equal(note.type, 'note');
    assert.equal(note.title, 'Idea');
    assert.equal(note.status, null);
    assert.equal(note.priority, 0);
    assert.deepEqual(note.tags, []);
    assert.equal(note.createdAt, NOW);

    const task = buildItem({ type: 'task', title: 'Submit essay' }, ID, NOW);
    assert.equal(task.status, 'todo');
  });

  it('names journals after their date', () => {
    const j = buildItem({ type: 'journal', start: '2026-12-07', title: 'ignored' }, ID, NOW);
    assert.equal(j.title, '2026-12-07');
  });

  it('normalises tags and text', () => {
    const item = buildItem({ title: 'Ka\u0308ytto\u0308', tags: ['#Työ', 'työ', 'Kesä'], body: 'a\r\nb' }, ID, NOW);
    assert.equal(item.title, 'Käyttö');
    assert.deepEqual(item.tags, ['työ', 'kesä']);
    assert.equal(item.body, 'a\nb');
  });

  it('rejects invalid fields', () => {
    assert.throws(() => buildItem({ type: 'task', status: 'finished' }, ID, NOW), ValidationError);
    assert.throws(() => buildItem({ due: '7.12.2026' }, ID, NOW), ValidationError);
    assert.throws(() => buildItem({ priority: 5 }, ID, NOW), ValidationError);
    assert.throws(() => buildItem({ start: '2026-12-07T10:00', end: '2026-12-07T09:00' }, ID, NOW), /end is before start/);
    assert.throws(() => buildItem({ start: '2026-12-07', end: '2026-12-07T09:00' }, ID, NOW), ValidationError);
    assert.throws(() => buildItem({ rrule: 'every tuesday' }, ID, NOW), ValidationError);
    assert.throws(() => buildItem({ type: 'banana' as never }, ID, NOW), ValidationError);
  });

  it('accepts recurrence rules with or without the RRULE: prefix', () => {
    assert.equal(buildItem({ rrule: 'RRULE:freq=weekly;byday=MO,WE' }, ID, NOW).rrule, 'FREQ=WEEKLY;BYDAY=MO,WE');
  });
});

describe('patching items', () => {
  it('sets and clears completedAt with the status', () => {
    const task = buildItem({ type: 'task', title: 'T' }, ID, NOW);
    const done = applyPatch(task, { status: 'done' }, LATER);
    assert.equal(done.completedAt, LATER);
    assert.equal(done.updatedAt, LATER);
    const reopened = applyPatch(done, { status: 'todo' }, LATER);
    assert.equal(reopened.completedAt, null);
  });

  it('keeps fields that are not in the patch and clears those set to null', () => {
    const task = buildItem({ type: 'task', title: 'T', due: '2026-12-10', priority: 2 }, ID, NOW);
    const next = applyPatch(task, { due: null }, LATER);
    assert.equal(next.due, null);
    assert.equal(next.priority, 2);
    assert.equal(next.title, 'T');
  });

  it('gives a sensible status when the type changes', () => {
    const note = buildItem({ title: 'Call the bank' }, ID, NOW);
    const task = applyPatch(note, { type: 'task' }, LATER);
    assert.equal(task.status, 'todo');
    const back = applyPatch(task, { type: 'note' }, LATER);
    assert.equal(back.status, null);
  });
});
