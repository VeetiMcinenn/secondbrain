import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { loadMigrations, migrate } from '../../src/storage/db.ts';
import { buildItem } from '../../src/core/items.ts';
import { ftsQuery, makeFilter, parseDateRange, parseSearchQuery, titleBoost, trigramQuery, type SearchContext } from '../../src/core/search.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const TODAY = '2026-12-07'; // Monday

describe('search query syntax', () => {
  it('reads words, phrases and filters', () => {
    const q = parseSearchQuery('graph "shortest path" -draft type:note #DSA -#old is:open link:Matti in:"Data Structures" date:>=15.12. created:2026-12', TODAY);
    assert.deepEqual(q.terms, ['graph']);
    assert.deepEqual(q.phrases, ['shortest path']);
    assert.deepEqual(q.exclude, ['draft']);
    assert.deepEqual(q.types, ['note']);
    assert.deepEqual(q.tags, ['dsa']);
    assert.deepEqual(q.notTags, ['old']);
    assert.deepEqual(q.is, ['open']);
    assert.deepEqual(q.links, ['Matti']);
    assert.deepEqual(q.within, ['Data Structures']);
    assert.deepEqual(q.dates, [
      { field: 'date', from: '2026-12-15', to: null },
      { field: 'created', from: '2026-12-01', to: '2026-12-31' },
    ]);
    assert.deepEqual(q.warnings, []);
  });

  it('understands Finnish keywords and values', () => {
    const q = parseSearchQuery('tyyppi:tehtävä on:myöhässä pvm:viikko -tyyppi:tapahtuma kirja', TODAY);
    assert.deepEqual([q.types, q.notTypes, q.is, q.terms], [['task'], ['event'], ['overdue'], ['kirja']]);
    assert.deepEqual(q.dates, [{ field: 'date', from: '2026-12-07', to: '2026-12-13' }]);
  });

  it('treats [[Title]] as a link filter and keeps unknown keys as words', () => {
    const q = parseSearchQuery('[[Matti Meikäläinen]] type:banana http://example.com', TODAY);
    assert.deepEqual(q.links, ['Matti Meikäläinen']);
    assert.deepEqual(q.terms, ['http://example.com']);
    assert.deepEqual(q.warnings, ['type:banana']);
  });

  it('reads date ranges', () => {
    assert.deepEqual(parseDateRange('<pe', TODAY), { from: null, to: '2026-12-10' });
    assert.deepEqual(parseDateRange('7.12..20.12.', TODAY), { from: '2026-12-07', to: '2026-12-20' });
    assert.deepEqual(parseDateRange('month', TODAY), { from: '2026-12-01', to: '2026-12-31' });
    assert.deepEqual(parseDateRange('2027-02', TODAY), { from: '2027-02-01', to: '2027-02-28' });
    assert.deepEqual(parseDateRange('tänään', TODAY), { from: TODAY, to: TODAY });
    assert.equal(parseDateRange('nonsense', TODAY), null);
  });

  it('builds a safe FTS5 expression', () => {
    const q = parseSearchQuery('graph äiti "a b" -x', TODAY);
    assert.equal(ftsQuery(q), '"graph"* AND "äiti"* AND "a b"');
    assert.equal(ftsQuery(parseSearchQuery('ab"cd', TODAY)), '"ab""cd"*');
    assert.equal(ftsQuery(parseSearchQuery('!!! ---', TODAY)), '');
  });

  it('looks inside words only for words of three letters or more', () => {
    assert.equal(trigramQuery(parseSearchQuery('koe "väli koe"', TODAY)), '"koe" AND "väli koe"');
    assert.equal(trigramQuery(parseSearchQuery('koe ai', TODAY)), '');
    assert.equal(trigramQuery(parseSearchQuery('type:note', TODAY)), '');
  });
});

describe('search filters', () => {
  let n = 0;
  const make = (input: ItemInput, parentId: string | null = null): Item => ({
    ...buildItem(input, `01kf${String(n++).padStart(22, '0')}`, '2026-12-01T10:00:00.000Z'),
    parentId,
  });
  const thesis = make({ type: 'project', title: 'Thesis' });
  const chapter = make({ type: 'task', title: 'Write chapter 1', due: '2026-12-04', tags: ['writing'] }, thesis.id);
  const sub = make({ type: 'task', title: 'Find sources', status: 'done' }, chapter.id);
  const note = make({ type: 'note', title: 'Reading list', body: 'Start with #books and [[Thesis]]' });
  const event = make({ type: 'event', title: 'Seminar', start: '2026-12-16T10:00' });
  const all = [thesis, chapter, sub, note, event];
  const ctx: SearchContext = {
    today: TODAY,
    tz: 'Europe/Helsinki',
    idsByTitle: (title) => all.filter((i) => i.title.toLowerCase().startsWith(title.toLowerCase())).map((i) => i.id),
    neighbours: (id) => (id === thesis.id ? [note.id, chapter.id] : []),
    parentOf: (id) => all.find((i) => i.id === id)?.parentId ?? null,
  };
  const find = (text: string) => all.filter(makeFilter(parseSearchQuery(text, TODAY), ctx)).map((i) => i.title);

  it('filters by type, tag (inline tags too) and state', () => {
    assert.deepEqual(find('type:task'), ['Write chapter 1', 'Find sources']);
    assert.deepEqual(find('#books'), ['Reading list']);
    assert.deepEqual(find('is:open'), ['Thesis', 'Write chapter 1']);
    assert.deepEqual(find('is:done'), ['Find sources']);
    assert.deepEqual(find('is:overdue'), ['Write chapter 1']);
    assert.deepEqual(find('-is:open type:task'), ['Find sources']);
  });

  it('filters by links, belonging and dates', () => {
    assert.deepEqual(find('[[Thesis]]'), ['Write chapter 1', 'Reading list']);
    assert.deepEqual(find('in:Thesis'), ['Write chapter 1', 'Find sources']);
    assert.deepEqual(find('date:>=10.12.'), ['Seminar']);
    assert.deepEqual(find('date:week'), []);
    assert.deepEqual(find('created:2026-12-01 type:project'), ['Thesis']);
    assert.deepEqual(find('-reading type:note'), []);
  });

  it('ranks title matches', () => {
    const q = parseSearchQuery('write chap', TODAY);
    assert.equal(titleBoost('Write chapter 1', q), 2);
    assert.equal(titleBoost('Chapter to write', q), 1);
    assert.equal(titleBoost('Something else', q), 0);
  });
});

describe('searching the store', () => {
  let t: TestStore;
  beforeEach(() => {
    t = openTestStore();
    const s = t.store;
    s.create({ type: 'note', title: 'Äitienpäivä', body: 'Osta kukkia ja kakku.' });
    s.create({ type: 'note', title: 'Aitiopaikka', body: 'Konsertti aitiosta.' });
    s.create({ type: 'task', title: 'Graph algorithms exercise', tags: ['dsa'] });
    s.create({ type: 'note', title: 'Dijkstra', body: 'Finds the shortest path in graphs with non-negative weights.' });
    s.create({ type: 'note', title: 'Exam prep', body: 'Review [[Dijkstra]] first.' });
  });
  afterEach(() => t.cleanup());
  const titles = (text: string) => t.store.search(text).hits.map((h) => h.item.title);

  it('keeps ä, ö and å distinct, ignores case and accepts decomposed input', () => {
    assert.deepEqual(titles('äiti'), ['Äitienpäivä']);
    assert.deepEqual(titles('ÄITI'), ['Äitienpäivä']);
    assert.deepEqual(titles('aiti'), ['Aitiopaikka']);
    assert.deepEqual(titles('a\u0308iti'), ['Äitienpäivä']);
    assert.deepEqual(titles('kukkia'), ['Äitienpäivä']);
  });

  it('matches word starts, ranks titles first and returns highlighted snippets', () => {
    assert.deepEqual(titles('graph'), ['Graph algorithms exercise', 'Dijkstra']);
    const dijkstra = t.store.search('graph').hits[1];
    assert.ok(dijkstra.snippet?.includes('\u0001graphs\u0002'), dijkstra.snippet ?? 'no snippet');
    assert.deepEqual(titles('"shortest path"'), ['Dijkstra']);
    assert.deepEqual(titles('"path shortest"'), []);
    assert.deepEqual(titles('graph -dijkstra'), ['Graph algorithms exercise']);
  });

  it('finds words inside compound words after whole-word matches', () => {
    t.store.create({ type: 'note', title: 'Päivän sää', body: 'Pilvistä.' });
    const hits = t.store.search('päivä').hits;
    assert.deepEqual(hits.map((h) => [h.item.title, h.inside]), [['Päivän sää', false], ['Äitienpäivä', true]]);
    assert.ok(hits[1].snippet === null || !hits[1].snippet.includes('päivä'), 'snippet comes from the body');
    assert.deepEqual(titles('päivä type:note -sää'), ['Äitienpäivä']);
    assert.deepEqual(titles('pä'), ['Päivän sää']);
  });

  it('combines text with filters and follows links', () => {
    assert.deepEqual(titles('graph type:task'), ['Graph algorithms exercise']);
    assert.deepEqual(titles('#dsa'), ['Graph algorithms exercise']);
    assert.deepEqual(titles('[[Dijkstra]]'), ['Exam prep']);
    assert.equal(t.store.search('type:note').total, 4);
  });

  it('fills the substring index when an older database is upgraded', () => {
    const db = new DatabaseSync(':memory:');
    const migrations = loadMigrations();
    migrate(db, migrations.slice(0, 1));
    db.prepare('INSERT INTO items_fts(item_id, title, body, tags) VALUES (?, ?, ?, ?)').run('x', 'Kurssikoe', '', '');
    migrate(db, migrations);
    const rows = db.prepare(`SELECT item_id FROM items_trigram WHERE items_trigram MATCH '"koe"'`).all();
    assert.deepEqual(rows.map((r) => r.item_id), ['x']);
    db.close();
  });

  it('follows edits and deletions', () => {
    const [prep] = t.store.findByTitle('Exam prep');
    t.store.update(prep.id, { body: 'Flashcards about heaps.' });
    assert.deepEqual(titles('heaps'), ['Exam prep']);
    assert.deepEqual(titles('eaps'), ['Exam prep']);
    t.store.remove(prep.id);
    assert.deepEqual(titles('heaps'), []);
    assert.deepEqual(titles('eaps'), []);
  });
});
