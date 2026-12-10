import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trapTarget } from '../../src/web/lib/focus.ts';
import { gotoMode, type Timers } from '../../src/web/lib/goto.ts';

test('trapTarget cycles Tab and Shift+Tab inside a dialog', () => {
  assert.equal(trapTarget(2, 3, false), 0, 'Tab on the last wraps to the first');
  assert.equal(trapTarget(0, 3, true), 2, 'Shift+Tab on the first wraps to the last');
  assert.equal(trapTarget(1, 3, false), null, 'inside: the browser moves');
  assert.equal(trapTarget(1, 3, true), null);
  assert.equal(trapTarget(-1, 3, false), 0, 'from the dialog itself: first');
  assert.equal(trapTarget(-1, 3, true), 2, 'from the dialog itself: last');
  assert.equal(trapTarget(0, 1, false), 0, 'one element keeps focus');
  assert.equal(trapTarget(-1, 0, false), -1, 'nothing focusable: stay on the dialog');
});

function fakeTimers() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    set: (fn, ms) => {
      const id = next++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (id) => {
      pending.delete(id as number);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...pending]) {
      if (t.at <= now) {
        pending.delete(id);
        t.fn();
      }
    }
  };
  return { timers, advance, pending };
}

test('gotoMode: a second G restarts the window instead of being cut short by the first', () => {
  const { timers, advance, pending } = fakeTimers();
  const goto = gotoMode(1500, timers);
  goto.start(); // G
  advance(1000);
  assert.equal(goto.active, true);
  goto.end(); // the second G is the target (G G = Graph)…
  goto.start(); // …and a third G opens a new window
  advance(600); // 1.6 s after the first G: its timer must not end the new window
  assert.equal(goto.active, true);
  advance(1000);
  assert.equal(goto.active, false, 'the window still closes after 1.5 s');
  assert.equal(pending.size, 0);
});

test('gotoMode: end() clears the timer', () => {
  const { timers, pending } = fakeTimers();
  const goto = gotoMode(1500, timers);
  goto.start();
  goto.start();
  assert.equal(pending.size, 1, 'restarting replaces the timer');
  goto.end();
  assert.equal(goto.active, false);
  assert.equal(pending.size, 0);
});
