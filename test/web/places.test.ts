import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Item } from '../../src/core/types.ts';
import { mergeSuggestions, recentPlaces } from '../../src/web/lib/places.ts';

let n = 0;
const ev = (location: unknown, updatedAt: string, more: Partial<Item> = {}): Item =>
  ({ id: `e${++n}`, type: 'event', title: 'x', props: { location, ...(more.props ?? {}) }, deletedAt: null, updatedAt, ...more, ...(more.props ? { props: { location, ...more.props } } : {}) }) as unknown as Item;

describe('place suggestions', () => {
  const items = [
    ev('Exactum, Pietari Kalmin katu 5, Helsinki', '2026-12-01T10:00:00Z'),
    ev('exactum, pietari kalmin katu 5, helsinki', '2026-12-05T10:00:00Z', { props: { geo: '60.20471,24.96211' } }),
    ev('UniCafe Exactum', '2026-12-07T10:00:00Z'),
    ev('Kumpula Exactum lobby\nSecond line ignored', '2026-11-01T10:00:00Z'),
    ev('Trashed Exactum', '2026-12-08T10:00:00Z', { deletedAt: '2026-12-08T11:00:00Z' }),
    ev('Exactum task', '2026-12-08T10:00:00Z', { type: 'task' }),
    ev(42, '2026-12-08T10:00:00Z'),
  ];

  it('finds earlier event places, start matches first, then the newest, once each', () => {
    assert.deepEqual(recentPlaces(items, 'exa'), [
      { label: 'exactum, pietari kalmin katu 5, helsinki', geo: '60.20471,24.96211', source: 'recent' },
      { label: 'UniCafe Exactum', geo: null, source: 'recent' },
      { label: 'Kumpula Exactum lobby', geo: null, source: 'recent' },
    ]);
  });

  it('ignores accents and case, and needs something typed', () => {
    const cafe = [ev('Café Regatta, Merikannontie 8', '2026-12-01T10:00:00Z')];
    assert.equal(recentPlaces(cafe, 'cafe reg')[0].label, 'Café Regatta, Merikannontie 8');
    assert.deepEqual(recentPlaces(items, '   '), []);
    assert.equal(recentPlaces(items, 'exa', 1).length, 1);
  });

  it('keeps coordinates found on any use of the same place', () => {
    const list = [ev('Physicum', '2026-12-01T10:00:00Z', { props: { geo: '60.20410,24.96300' } }), ev('Physicum', '2026-12-06T10:00:00Z')];
    assert.deepEqual(recentPlaces(list, 'phys'), [{ label: 'Physicum', geo: '60.20410,24.96300', source: 'recent' }]);
  });

  it('lists HSL results after recent places, without repeats', () => {
    const recent = [{ label: 'Exactum', geo: null, source: 'recent' as const }];
    const hsl = [
      { label: 'exactum', geo: '60.2,24.9', source: 'hsl' as const },
      { label: 'Exactum, Pietari Kalmin katu 5, Helsinki', geo: '60.20471,24.96211', source: 'hsl' as const },
      { label: 'Exactum, Pietari Kalmin katu 5, Helsinki', geo: '60.20471,24.96211', source: 'hsl' as const },
    ];
    assert.deepEqual(mergeSuggestions(recent, hsl).map((p) => `${p.source}:${p.label}`), ['recent:Exactum', 'hsl:Exactum, Pietari Kalmin katu 5, Helsinki']);
  });
});
