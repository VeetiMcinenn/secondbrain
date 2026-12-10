import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClickGuard } from '../../src/web/lib/click-guard.ts';

describe('task checkbox click guard', () => {
  it('ignores a double-click and quick repeats, then allows clicks again', () => {
    let t = 1000;
    const allow = createClickGuard(500, () => t);
    assert.equal(allow(1), true);
    t += 250;
    assert.equal(allow(2), false, 'second click of a double-click');
    assert.equal(allow(1), false, 'a separate click 250 ms later');
    t += 300;
    assert.equal(allow(1), true, 'over 500 ms after the last completion');
    t += 1000;
    assert.equal(allow(0), true, 'keyboard activation has detail 0');
  });
});
