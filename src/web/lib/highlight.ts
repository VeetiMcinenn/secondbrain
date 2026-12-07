// Splitting text into highlighted and plain parts for search results.
// Matching is case-insensitive, but ä, ö and å stay their own letters.

export interface Segment {
  text: string;
  mark: boolean;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Mark every place where a word starts with one of the terms (or anywhere, for matches inside words). */
export function highlightTerms(text: string, terms: string[], anywhere = false): Segment[] {
  const words = terms
    .map((t) => t.normalize('NFC').trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (words.length === 0) return [{ text, mark: false }];
  const re = new RegExp(`${anywhere ? '' : '(?<![\\p{L}\\p{N}])'}(${words.map(escapeRe).join('|')})`, 'giu');
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), mark: false });
    out.push({ text: m[0], mark: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), mark: false });
  return out;
}

/**
 * Server snippets wrap matches in \u0001 … \u0002. Also drop markdown syntax
 * that reads badly out of context ([[ ]], **, headings, backticks).
 */
export function snippetSegments(snippet: string): Segment[] {
  const clean = snippet
    .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1')
    .replace(/\[\[([^\]#]*)#[^\]]*\]\]/g, '$1')
    .replace(/\[\[|\]\]/g, '')
    .replace(/(^|\n)\s*[-*+]\s+\[[ xX]\]\s*/g, '$1')
    .replace(/(^|\s)#{1,6}\s/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const out: Segment[] = [];
  for (const part of clean.split(/(\u0001[^\u0002]*\u0002)/)) {
    if (!part) continue;
    if (part.startsWith('\u0001')) out.push({ text: part.slice(1, -1), mark: true });
    else out.push({ text: part.replace(/[\u0001\u0002]/g, ''), mark: false });
  }
  return out;
}
