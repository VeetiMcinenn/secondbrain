import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { durationText } from '../../src/web/lib/glance.ts';

describe('durations', () => {
  it('formats durations in both languages', () => {
    assert.deepEqual([durationText(175, 'en'), durationText(175, 'fi'), durationText(45, 'en'), durationText(120, 'fi'), durationText(-5, 'en')], [
      '2 h 55 min',
      '2 t 55 min',
      '45 min',
      '2 t',
      '0 min',
    ]);
  });
});
