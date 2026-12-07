import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { highlightTerms, snippetSegments } from '../../src/web/lib/highlight.ts';

const show = (segments: { text: string; mark: boolean }[]) => segments.map((s) => (s.mark ? `[${s.text}]` : s.text)).join('');

describe('search highlighting', () => {
  it('marks word starts, ignoring case but not ä/ö/å', () => {
    assert.equal(show(highlightTerms('Graph algorithms and paragraphs', ['graph'])), '[Graph] algorithms and paragraphs');
    assert.equal(show(highlightTerms('Äitienpäivä ja aitio', ['äiti'])), '[Äiti]enpäivä ja aitio');
    assert.equal(show(highlightTerms('Shortest path first', ['shortest path', 'first'])), '[Shortest path] [first]');
    assert.equal(show(highlightTerms('No terms (a+b)', ['a+b', ''])), 'No terms ([a+b])');
    assert.equal(show(highlightTerms('Kurssikoe ja koe', ['koe'], true)), 'Kurssi[koe] ja [koe]');
  });

  it('turns server snippets into marked text without markdown noise', () => {
    assert.equal(show(snippetSegments('Review [[\u0001Dijkstra\u0002]] **first**\n## Notes')), 'Review [Dijkstra] first Notes');
    assert.equal(show(snippetSegments('…the \u0001graphs\u0002 with weights')), '…the [graphs] with weights');
    assert.equal(show(snippetSegments('See [[Dijkstra|the \u0001algorithm\u0002]] and [[Heaps#Binary]]\n- [x] done')), 'See the [algorithm] and Heaps done');
  });
});
