// Small fuzzy matcher for pickers, [[link]] autocomplete and the command
// palette. Case-insensitive and NFC-normalised, but ä/ö/å are distinct
// letters (as in Finnish), so "aiti" does not match "äiti".
import { titleKey } from '../../core/text.ts';

/**
 * Score how well `query` matches `text` (higher is better), or -1 for no match.
 * All query characters must appear in order; prefix, word-start and
 * consecutive matches score higher.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = titleKey(query);
  const t = titleKey(text);
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const wordStart = t.indexOf(' ' + q);
  if (wordStart !== -1) return 600 - wordStart;
  const contains = t.indexOf(q);
  if (contains !== -1) return 400 - contains;
  let score = 0;
  let ti = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 1 + streak * 2 + (found === 0 || t[found - 1] === ' ' ? 5 : 0);
    ti = found + 1;
  }
  return Math.max(1, 200 - (t.length - q.length) + score);
}

/** Rank items by fuzzy score of their title; drops non-matches. */
export function fuzzyRank<T>(query: string, items: T[], title: (item: T) => string, limit = 50): T[] {
  if (!query.trim()) return items.slice(0, limit);
  return items
    .map((item) => ({ item, score: fuzzyScore(query, title(item)) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
}
