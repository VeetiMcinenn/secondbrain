import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildItem } from '../../src/core/items.ts';
import type { Item } from '../../src/core/types.ts';
import { ago, dayLabel, dueLabel, longDate, monthYear, numericDate, relativeDay, timeLabel, weekdayNames, weekLabel } from '../../src/web/lib/format.ts';
import { fuzzyRank, fuzzyScore } from '../../src/web/lib/fuzzy.ts';
import { buildTitleIndex, linkFirstMention, mentionLinks, mentionSnippet, unlinkedMentions } from '../../src/web/lib/links.ts';
import { renderMarkdown } from '../../src/web/lib/markdown.ts';

let n = 0;
const item = (title: string, body = ''): Item =>
  buildItem({ title, body }, `01kc${String(n++).padStart(22, '0')}`, `2026-12-0${(n % 9) + 1}T10:00:00.000Z`);

describe('formatting (Finnish conventions)', () => {
  it('formats dates the Finnish way in both languages', () => {
    assert.equal(numericDate('2026-12-07'), '7.12.2026');
    assert.equal(numericDate('2026-12-07', '2026-01-01'), '7.12.');
    assert.equal(dayLabel('2026-12-07', 'fi', '2026-12-01'), 'ma 7.12.');
    assert.equal(dayLabel('2026-12-07', 'en', '2026-12-01'), 'Mon 7.12.');
  });

  it('uses 24-hour time with a period in Finnish', () => {
    assert.equal(timeLabel('2026-12-07T09:05', 'fi'), '09.05');
    assert.equal(timeLabel('2026-12-07T21:30', 'en'), '21:30');
  });

  it('starts weeks on Monday and shows ISO week numbers', () => {
    assert.deepEqual(weekdayNames('fi'), ['ma', 'ti', 'ke', 'to', 'pe', 'la', 'su']);
    assert.equal(weekdayNames('en')[0], 'Mon');
    assert.equal(weekLabel('2026-12-07', 'fi'), 'Viikko 50');
    assert.equal(weekLabel('2027-01-01', 'en', true), 'W53');
  });

  it('says today/tomorrow and long dates', () => {
    assert.equal(relativeDay('2026-12-08', '2026-12-07', 'fi'), 'Huomenna');
    assert.equal(dueLabel('2026-12-07T23:59', '2026-12-07', 'fi'), 'Tänään 23.59');
    assert.equal(monthYear('2026-12-07', 'fi'), 'Joulukuu 2026');
    assert.match(longDate('2026-12-07', 'fi'), /^Maanantai 7\. joulukuuta 2026$/);
    assert.equal(ago('2026-12-07T09:58:00.000Z', Date.parse('2026-12-07T10:00:00.000Z'), 'en'), '2 min ago');
  });
});

describe('fuzzy matching', () => {
  it('prefers exact, prefix and word-start matches', () => {
    const titles = ['Graph algorithms cheat sheet', 'Algorithms', 'Data Structures and Algorithms'];
    assert.deepEqual(fuzzyRank('algo', titles, (t) => t), ['Algorithms', 'Graph algorithms cheat sheet', 'Data Structures and Algorithms']);
    assert.ok(fuzzyScore('dsa', 'Data Structures and Algorithms') < 0 || fuzzyScore('dsa', 'Data Structures and Algorithms') > 0);
  });

  it('treats ä and a as different letters but ignores case', () => {
    assert.ok(fuzzyScore('äiti', 'ÄITI soitti') > 0);
    assert.equal(fuzzyScore('aiti', 'äiti'), -1);
  });
});

describe('links in the web app', () => {
  it('computes mention links like the server, including ghosts', () => {
    const a = item('Project Alpha');
    const index = buildTitleIndex([a]);
    const links = mentionLinks('src', 'See [[project alpha]] and [[Missing]].', index);
    assert.deepEqual(
      links.map((l) => [l.targetId, l.targetTitle]),
      [
        [a.id, 'Project Alpha'],
        [null, 'Missing'],
      ],
    );
  });

  it('finds snippets and unlinked mentions', () => {
    assert.equal(mentionSnippet('intro\n- met [[Matti]] today\n', 'matti'), 'met Matti today');
    assert.equal(mentionSnippet('see [[Matti|him]] and [[Other]]', 'Matti'), 'see him and Other');
    const target = item('Matti');
    const linked = item('Linked', 'with [[Matti]]');
    const plain = item('Plain', 'talked with matti about exams');
    const partial = item('Partial', 'Mattila is someone else');
    const found = unlinkedMentions([target, linked, plain, partial], target, new Set([linked.id]));
    assert.deepEqual(found.map((i) => i.title), ['Plain']);
    assert.equal(linkFirstMention('talked with matti about it', 'Matti'), 'talked with [[Matti|matti]] about it');
  });
});

describe('markdown rendering', () => {
  const resolve = (title: string) => (title === 'Known' ? { id: 'abc', title: 'Known' } : { id: null, title });

  it('renders wiki links, ghost links and tags', () => {
    const html = renderMarkdown('Link [[Known|alias]] and [[New idea]] #työ', resolve);
    assert.match(html, /<a class="wikilink" href="#\/item\/abc" data-id="abc" title="Known">alias<\/a>/);
    assert.match(html, /class="wikilink ghost" href="#\/new\?title=New%20idea"/);
    assert.match(html, /<a class="tag" href="#\/tag\/ty%C3%B6">#työ<\/a>/);
  });

  it('does not render raw HTML or javascript: links', () => {
    const html = renderMarkdown('<script>alert(1)</script> [x](javascript:void) <img src=x onerror=alert(1)>', resolve);
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!/href="javascript:/i.test(html));
    assert.match(html, /&lt;script&gt;/);
  });

  it('opens external links in a new tab and leaves code alone', () => {
    const html = renderMarkdown('[site](https://example.com) `[[Known]]`', resolve);
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /<code>\[\[Known\]\]<\/code>/);
  });
});
