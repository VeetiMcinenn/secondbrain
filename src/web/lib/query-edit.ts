// Editing a search query through the filter buttons. The query text stays the
// single source of truth (it is also the URL), so typed and clicked filters
// always agree, in either language.
import { canonicalValue, tokenizeQuery, type FilterKey, type QueryToken } from '../../core/search.ts';
import { nfc } from '../../core/text.ts';

/** Values of the (not negated) filters with this key, in English form. */
export function filterValues(text: string, key: FilterKey): string[] {
  return tokenizeQuery(text)
    .filter((t) => t.key === key && !t.neg)
    .map((t) => canonicalValue(key, t.value));
}

function without(text: string, drop: (t: QueryToken) => boolean): string {
  const s = nfc(text);
  let out = '';
  let last = 0;
  for (const token of tokenizeQuery(s)) {
    if (!drop(token)) continue;
    out += s.slice(last, token.start);
    last = token.end;
  }
  return (out + s.slice(last)).replace(/\s+/g, ' ').trim();
}

function format(key: FilterKey, value: string): string {
  if (key === 'tag') return `#${value}`;
  return /\s/.test(value) ? `${key}:"${value}"` : `${key}:${value}`;
}

const append = (text: string, part: string): string => [nfc(text).trim(), part].filter(Boolean).join(' ');

/** Replace every filter with this key by one value, or remove them (null). */
export function setFilter(text: string, key: FilterKey, value: string | null): string {
  const rest = without(text, (t) => t.key === key && !t.neg);
  return value === null ? rest : append(rest, format(key, value));
}

/** Add the filter when missing, remove it when present (for filters that combine, like type). */
export function toggleFilter(text: string, key: FilterKey, value: string): string {
  if (!filterValues(text, key).includes(value)) return append(text, format(key, value));
  return without(text, (t) => t.key === key && !t.neg && canonicalValue(key, t.value) === value);
}
