import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildItem } from '../../src/core/items.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';
import { paletteEntries, type Command, type PaletteEntry } from '../../src/web/lib/palette.ts';
import { filterValues, setFilter, toggleFilter } from '../../src/web/lib/query-edit.ts';

const TODAY = '2026-12-07';
let n = 0;
const item = (input: ItemInput): Item => buildItem(input, `01kg${String(n++).padStart(22, '0')}`, '2026-12-01T10:00:00.000Z');
const command = (id: string, label: string, keywords: string[] = []): Command => ({ id, label, keywords, icon: 'zap', run: () => {} });

const items = [
  item({ type: 'project', title: 'Calculus II' }),
  item({ type: 'note', title: 'Graph theory' }),
  item({ type: 'task', title: 'Graph exercises', status: 'done' }),
  item({ type: 'task', title: 'Grade the essays' }),
];
const commands = [
  command('goto-calendar', 'Go to Calendar', ['kalenteri']),
  command('new-note', 'New note', ['uusi muistiinpano']),
  command('theme', 'Switch to dark theme', ['tumma teema']),
];
const base = { commands, items, tags: [['dsa', 4], ['books', 2], ['dance', 1]] as [string, number][], recent: [] as string[], today: TODAY };

const describeEntry = (e: PaletteEntry): string => {
  switch (e.kind) {
    case 'command':
      return `>${e.command.id}`;
    case 'item':
      return e.item.title;
    case 'tag':
      return `#${e.tag}`;
    case 'date':
      return `@${e.date}${e.time ? ` ${e.time}` : ''}`;
    case 'search':
      return `?${e.query}`;
  }
};
const show = (query: string, extra: Partial<typeof base> = {}) => paletteEntries({ ...base, ...extra, query }).map(describeEntry);

describe('command palette', () => {
  it('mixes items and commands, best first, and always offers the full search', () => {
    assert.deepEqual(show('cal'), ['Calculus II', '>goto-calendar', '?cal']);
    assert.deepEqual(show('kalenteri'), ['>goto-calendar', '?kalenteri']);
    assert.deepEqual(show('graph'), ['Graph theory', 'Graph exercises', '?graph']);
  });

  it('does not match commands on scattered letters', () => {
    assert.ok(!show('gte').includes('>theme'));
  });

  it('prefers recently opened items', () => {
    assert.deepEqual(show('gra'), ['Graph theory', 'Grade the essays', 'Graph exercises', '?gra']);
    assert.deepEqual(show('gra', { recent: [items[3].id] }), ['Grade the essays', 'Graph theory', 'Graph exercises', '?gra']);
  });

  it('shows recent items and all commands when empty', () => {
    assert.deepEqual(show('', { recent: ['missing', items[1].id] }), ['Graph theory', '>goto-calendar', '>new-note', '>theme']);
  });

  it('lists only commands after > and only tags after #', () => {
    assert.deepEqual(show('>'), ['>goto-calendar', '>new-note', '>theme']);
    assert.deepEqual(show('> tumma'), ['>theme']);
    assert.deepEqual(show('#'), ['#dsa', '#books', '#dance']);
    assert.deepEqual(show('#d'), ['#dsa', '#dance', '?#d']);
  });

  it('offers the calendar for dates in either language', () => {
    assert.deepEqual(show('15.12.'), ['@2026-12-15', '?15.12.']);
    assert.deepEqual(show('huomenna'), ['@2026-12-08', '?huomenna']);
    assert.deepEqual(show('fri 14:00'), ['@2026-12-11 14:00', '?fri 14:00']);
  });
});

describe('editing a query with filter buttons', () => {
  it('reads filters written in either language', () => {
    assert.deepEqual(filterValues('tyyppi:tehtävä type:note kirja', 'type'), ['task', 'note']);
    assert.deepEqual(filterValues('#Koulu tag:dsa -#old', 'tag'), ['koulu', 'dsa']);
  });

  it('toggles combinable filters and replaces single ones', () => {
    assert.equal(toggleFilter('graph', 'type', 'note'), 'graph type:note');
    assert.equal(toggleFilter('graph tyyppi:muistiinpano', 'type', 'note'), 'graph');
    assert.equal(setFilter('graph on:avoin date:week', 'is', 'done'), 'graph date:week is:done');
    assert.equal(setFilter('graph is:open "exact  phrase"', 'is', null), 'graph "exact phrase"');
    assert.equal(setFilter('', 'date', 'today'), 'date:today');
    assert.equal(setFilter('x -is:done', 'is', 'open'), 'x -is:done is:open');
    assert.equal(setFilter('x', 'link', 'Matti Meikäläinen'), 'x link:"Matti Meikäläinen"');
  });
});
