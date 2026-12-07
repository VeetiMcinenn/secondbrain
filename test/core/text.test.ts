import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  allTags,
  compareTitles,
  extractTitleTags,
  linkTargets,
  maskCode,
  normalizeTag,
  parseInlineTags,
  parseWikiLinks,
  renameWikiLinks,
  safeFileName,
  splitCapture,
  titleKey,
} from '../../src/core/text.ts';
import { isId, newId } from '../../src/core/ids.ts';

describe('wiki links', () => {
  it('finds plain, aliased and heading links', () => {
    const links = parseWikiLinks('See [[Project Alpha]], [[Matti Meikäläinen|Matti]] and [[Notes#Week 2]].');
    assert.deepEqual(
      links.map((l) => [l.target, l.alias, l.heading]),
      [
        ['Project Alpha', null, null],
        ['Matti Meikäläinen', 'Matti', null],
        ['Notes', null, 'Week 2'],
      ],
    );
  });

  it('ignores links inside code', () => {
    const body = 'Real [[One]]\n```\n[[Not a link]]\n```\nand `[[Nope]]` but [[Two]]';
    assert.deepEqual(linkTargets(body), ['One', 'Two']);
  });

  it('deduplicates targets case-insensitively, keeping the first spelling', () => {
    assert.deepEqual(linkTargets('[[Äidinkieli]] [[äidinkieli]] [[ÄIDINKIELI]]'), ['Äidinkieli']);
  });

  it('treats decomposed and composed ä as the same title', () => {
    assert.equal(titleKey('Ka\u0308ytto\u0308'), titleKey('Käyttö'));
    assert.notEqual(titleKey('Käyttö'), titleKey('Kaytto'));
  });

  it('renames links but keeps aliases, headings and code untouched', () => {
    const body = '[[Old]] [[old|alias]] [[Old#Part]] `[[Old]]` [[Older]]';
    assert.equal(renameWikiLinks(body, 'Old', 'New name'), '[[New name]] [[New name|alias]] [[New name#Part]] `[[Old]]` [[Older]]');
  });

  it('masks code while keeping offsets', () => {
    const body = 'a `b` c';
    assert.equal(maskCode(body).length, body.length);
    assert.equal(maskCode(body), 'a     c');
  });
});

describe('tags', () => {
  it('parses inline #tags with Finnish letters and ignores headings, numbers and code', () => {
    const body = '# Heading\nTyö #työ ja #Kesä-2026, issue #12, `#code`, url http://x.fi/#anchor (#nested/tag)';
    assert.deepEqual(parseInlineTags(body), ['työ', 'kesä-2026', 'nested/tag']);
  });

  it('normalises tags', () => {
    assert.equal(normalizeTag('#Äidinkieli '), 'äidinkieli');
    assert.equal(normalizeTag('Two Words'), 'two-words');
    assert.equal(normalizeTag('#42'), '');
  });

  it('merges explicit and body tags', () => {
    assert.deepEqual(allTags({ tags: ['school'], body: 'about #ohtu and #school' }), ['school', 'ohtu']);
  });

  it('pulls tags out of a captured title', () => {
    assert.deepEqual(extractTitleTags('Soita Matille #työ huomenna #puhelu'), {
      title: 'Soita Matille huomenna',
      tags: ['työ', 'puhelu'],
    });
  });
});

describe('file names', () => {
  it('keeps Finnish letters and removes characters that are illegal on Windows', () => {
    assert.equal(safeFileName('Kokous: 12/12 klo 10.00? "tärkeä"'), 'Kokous 12 12 klo 10.00 tärkeä');
    assert.equal(safeFileName('[[Link]] #tag ^block'), 'Link tag block');
  });

  it('handles reserved and empty names', () => {
    assert.equal(safeFileName('CON'), 'CON_');
    assert.equal(safeFileName('   ...  '), 'Untitled');
    assert.equal(safeFileName('ends with dot.'), 'ends with dot');
  });
});

describe('capture', () => {
  it('uses the first line as the title', () => {
    assert.deepEqual(splitCapture('  Buy oat milk\nfrom the market  '), { title: 'Buy oat milk', body: 'from the market' });
  });

  it('shortens very long first lines and keeps the full text in the body', () => {
    const text = 'word '.repeat(60).trim();
    const { title, body } = splitCapture(text);
    assert.ok(title.endsWith('…'));
    assert.ok([...title].length <= 121);
    assert.equal(body, text);
  });
});

describe('sorting', () => {
  it('sorts å, ä, ö after z as in Finnish', () => {
    const sorted = ['Öljy', 'Ananas', 'Äiti', 'Zeta', 'Åbo', 'auto'].sort(compareTitles);
    assert.deepEqual(sorted, ['Ananas', 'auto', 'Zeta', 'Åbo', 'Äiti', 'Öljy']);
  });
});

describe('ids', () => {
  it('are unique, valid and time-sortable', () => {
    const a = newId(1_000_000);
    const b = newId(2_000_000);
    assert.ok(isId(a) && isId(b));
    assert.ok(a < b);
    assert.notEqual(newId(5), newId(5));
  });
});
