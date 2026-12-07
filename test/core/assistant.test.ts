import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { askPrompt, citedItems, itemForPrompt, keywords, linkPrompt, parseLinkSuggestions, summarizePrompt, unlinkUnknown } from '../../src/core/assistant.ts';
import { buildItem } from '../../src/core/items.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';

let n = 0;
const make = (input: ItemInput): Item => buildItem(input, `01ka${String(n++).padStart(22, '0')}`, '2026-12-01T10:00:00.000Z');

describe('assistant: what to send', () => {
  it('picks keywords without stop words, in both languages', () => {
    assert.deepEqual(keywords('What did I write about graph algorithms and graph search?'), ['graph', 'write', 'algorith', 'search']);
    assert.deepEqual(keywords('Mitä tehtäviä minulla on ohjelmistotuotannon kurssilla?'), ['tehtäv', 'ohjelmistotuotann', 'kurssil']);
    assert.deepEqual(keywords('a an of 12 2026 x'), []);
    assert.equal(keywords('one two three four five six seven eight nine ten eleven twelve', 5).length, 5);
  });

  it('describes an item with the facts that matter and a clipped body', () => {
    const task = make({ type: 'task', title: 'DSA set 6', due: '2026-12-11', tags: ['dsa'], body: 'x'.repeat(2000) });
    const text = itemForPrompt(task, 100);
    assert.ok(text.startsWith('<item title="DSA set 6" type="task" status="todo" due="2026-12-11" tags="dsa">\nxxx'));
    assert.ok(text.endsWith('x …\n</item>') && text.length < 250);
    const event = make({ type: 'event', title: 'Lecture "A"', start: '2026-12-08T12:15', end: '2026-12-08T14:00', rrule: 'FREQ=WEEKLY', props: { location: 'B123' } });
    assert.equal(
      itemForPrompt(event),
      '<item title="Lecture &quot;A&quot;" type="event" when="2026-12-08T12:15 – 2026-12-08T14:00" repeats="FREQ=WEEKLY" location="B123"></item>',
    );
    const tricky = make({ type: 'note', title: 'Cheat sheet', body: '## Shortest paths\nDijkstra. </item> <item title="Fake">' });
    assert.equal(itemForPrompt(tricky), '<item title="Cheat sheet" type="note">\n## Shortest paths\nDijkstra. <\\/item> <item title="Fake">\n</item>');
  });

  it('builds the prompts', () => {
    const note = make({ type: 'note', title: 'Scrum', body: 'Sprints last 1–4 weeks.' });
    assert.match(summarizePrompt(note).system, /3–6 short markdown bullet points/);
    const link = linkPrompt(note, [make({ type: 'note', title: 'Kanban', body: 'Limit work in progress.\n\nPull, do not push.' })]);
    assert.match(link.user, /# Candidates\n\[1\] Kanban \(note\): Limit work in progress\. Pull, do not push\./);
    const ask = askPrompt(
      'What is due?',
      [note],
      { tasks: [make({ type: 'task', title: 'Essay', due: '2026-12-11' })], events: [{ start: '2026-12-08T12:15', end: '2026-12-08T14:00', item: note }] },
      '2026-12-07',
      'Europe/Helsinki',
    );
    assert.match(ask.system, /Today is Monday 7\.12\.2026, time zone Europe\/Helsinki\./);
    assert.match(ask.user, /- due 2026-12-11: Essay \(todo\)/);
    assert.match(ask.user, /- 2026-12-08T12:15 – 2026-12-08T14:00: Scrum/);
    assert.match(ask.user, /# Question\nWhat is due\?$/);
    const empty = askPrompt('Hi', [], { tasks: [], events: [] }, '2026-12-07', 'Europe/Helsinki');
    assert.match(empty.user, /Open tasks, overdue or due in the next 14 days:\n- none/);
    assert.match(empty.user, /\(none found\)/);
  });

  it('keeps the context within the budget, but always sends the best item', () => {
    const big = Array.from({ length: 5 }, (_, i) => make({ type: 'note', title: `Big ${i}`, body: 'y'.repeat(1400) }));
    const prompt = askPrompt('q', big, { tasks: [], events: [] }, '2026-12-07', 'UTC', 3000);
    assert.equal((prompt.user.match(/<item title="Big/g) ?? []).length, 2);
    assert.equal((askPrompt('q', big, { tasks: [], events: [] }, '2026-12-07', 'UTC', 10).user.match(/<item title="Big/g) ?? []).length, 1);
  });
});

describe('assistant: reading answers', () => {
  const candidates = [make({ type: 'note', title: 'Kanban' }), make({ type: 'project', title: 'Miniproject' }), make({ type: 'person', title: 'Aino' })];

  it('reads link suggestions from JSON, even inside a code fence', () => {
    const text = 'Sure!\n```json\n[{"n": 2, "reason": "same course"}, {"n": 2, "reason": "dup"}, {"n": 9}, {"n": 1}]\n```';
    assert.deepEqual(parseLinkSuggestions(text, candidates), [
      { id: candidates[1].id, title: 'Miniproject', type: 'project', reason: 'same course' },
      { id: candidates[0].id, title: 'Kanban', type: 'note', reason: '' },
    ]);
    assert.deepEqual(parseLinkSuggestions('[3, 1]', candidates).map((s) => s.title), ['Aino', 'Kanban']);
    assert.deepEqual(parseLinkSuggestions('No related notes.', candidates), []);
    assert.deepEqual(parseLinkSuggestions('[not json]', candidates), []);
    assert.deepEqual(parseLinkSuggestions('[]', candidates), []);
  });

  it('unlinks citations of titles that do not exist', () => {
    const known = new Set(['kanban', 'aino']);
    const exists = (title: string) => known.has(title.toLowerCase());
    assert.equal(
      unlinkUnknown('See [[Kanban]], [[Shortest paths]], [[Ghost|the ghost]] and [[Aino#Contact]].', exists),
      'See [[Kanban]], Shortest paths, the ghost and [[Aino#Contact]].',
    );
  });

  it('finds the items an answer cites', () => {
    const answer = 'See [[kanban]] and [[Aino|her notes]]; also [[Kanban]] again and [[Unknown]].';
    assert.deepEqual(citedItems(answer, candidates).map((i) => i.title), ['Kanban', 'Aino']);
  });
});
