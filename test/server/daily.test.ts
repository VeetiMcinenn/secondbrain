import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { keepDailyNotes } from '../../src/server/daily.ts';
import { openTestStore } from '../helpers.ts';

describe('daily notes', () => {
  it('creates the journal entry at start and again when the day changes', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    try {
      let today = '2026-12-07';
      const created: string[] = [];
      const stop = keepDailyNotes({ today: () => today, ensureJournal: (date?: string) => (created.push(date!), null as never) }, 1000);
      assert.deepEqual(created, ['2026-12-07']);
      mock.timers.tick(1000);
      assert.deepEqual(created, ['2026-12-07'], 'same day: nothing new');
      today = '2026-12-08';
      mock.timers.tick(1000);
      assert.deepEqual(created, ['2026-12-07', '2026-12-08']);
      stop();
      today = '2026-12-09';
      mock.timers.tick(5000);
      assert.equal(created.length, 2, 'stopped');
    } finally {
      mock.timers.reset();
    }
  });

  it('keeps one entry per day in the real store', () => {
    const t = openTestStore();
    try {
      const stop = keepDailyNotes(t.store, 60_000);
      stop();
      keepDailyNotes(t.store, 60_000)();
      const journals = t.store.all().filter((i) => i.type === 'journal');
      assert.equal(journals.length, 1);
      assert.equal(journals[0].start, t.store.today());
    } finally {
      t.cleanup();
    }
  });
});
