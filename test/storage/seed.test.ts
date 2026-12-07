import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { seedSampleData, studyPeriods } from '../../sample/seed.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

let t: TestStore;
beforeEach(() => {
  t = openTestStore({ now: () => new Date('2026-12-07T08:00:00Z') });
});
afterEach(() => t.cleanup());

describe('sample data', () => {
  it('seeds every item type with resolved links', () => {
    const { items } = seedSampleData(t.store);
    assert.ok(items > 40);
    const types = new Set(t.store.all().map((i) => i.type));
    for (const type of ['note', 'task', 'event', 'project', 'person', 'resource', 'journal', 'course', 'period']) {
      assert.ok(types.has(type as never), `missing ${type}`);
    }
    const [matti] = t.store.findByTitle('Matti Meikäläinen');
    assert.ok(t.store.backlinks(matti.id).length >= 1);
    assert.equal(t.store.all().filter((i) => i.inbox).length, 3);
    assert.ok(t.store.journalFor('2026-12-07'));
  });

  it('puts courses in the current study period', () => {
    seedSampleData(t.store);
    const [period] = t.store.findByTitle('Period II 2026');
    const courses = t.store.children(period.id).filter((i) => i.type === 'course');
    assert.equal(courses.length, 3);
  });

  it('computes study periods for the academic year', () => {
    assert.equal(studyPeriods('2027-02-01')[2].title, 'Period III 2027');
    assert.equal(studyPeriods('2026-09-15')[0].start, '2026-09-01');
  });
});
