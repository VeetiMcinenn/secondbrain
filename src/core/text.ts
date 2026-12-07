// Text helpers: Unicode normalisation, [[wiki links]], #tags, file names and
// Finnish-aware sorting. Everything is NFC-normalised so that "ä" typed on a
// Finnish keyboard and "a + combining diaeresis" (as macOS file names may
// contain) are treated as the same letter. Note that ä/ö/å stay distinct from
// a/o: in Finnish they are separate letters.

export function nfc(text: string): string {
  return text.normalize('NFC');
}

/** Key used to match titles: NFC, trimmed, whitespace collapsed, case-insensitive. */
export function titleKey(title: string): string {
  return nfc(title).trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Clean a title for storage: NFC, single line, trimmed. */
export function cleanTitle(title: string): string {
  return nfc(title).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

/** Finnish collation: å, ä, ö sort after z; case-insensitive; numbers in natural order. */
export const fiCollator = new Intl.Collator('fi', { sensitivity: 'base', numeric: true });

export function compareTitles(a: string, b: string): number {
  return fiCollator.compare(a, b);
}

/**
 * Replace code (fenced blocks and `inline code`) with spaces, keeping offsets,
 * so links and tags inside code are ignored.
 */
export function maskCode(body: string): string {
  const lines = body.split('\n');
  let fence: string | null = null;
  const out: string[] = [];
  for (const line of lines) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      out.push(' '.repeat(line.length));
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      out.push(' '.repeat(line.length));
      continue;
    }
    out.push(line.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, (m) => ' '.repeat(m.length)));
  }
  return out.join('\n');
}

export interface WikiLink {
  /** Target title as written. */
  target: string;
  heading: string | null;
  alias: string | null;
  index: number;
  length: number;
}

const WIKI_LINK_RE = /\[\[([^\[\]|#^\n]+?)(?:#([^\[\]|\n]*))?(?:\|([^\[\]\n]*))?\]\]/g;

/** Find [[Title]], [[Title|alias]] and [[Title#Heading]] links outside code. */
export function parseWikiLinks(body: string): WikiLink[] {
  const masked = maskCode(body);
  const links: WikiLink[] = [];
  for (const m of masked.matchAll(WIKI_LINK_RE)) {
    const target = cleanTitle(m[1]);
    if (!target) continue;
    links.push({
      target,
      heading: m[2]?.trim() || null,
      alias: m[3]?.trim() || null,
      index: m.index ?? 0,
      length: m[0].length,
    });
  }
  return links;
}

/** Unique link targets of a body, in order of first appearance. */
export function linkTargets(body: string): string[] {
  const seen = new Map<string, string>();
  for (const link of parseWikiLinks(body)) {
    const key = titleKey(link.target);
    if (!seen.has(key)) seen.set(key, link.target);
  }
  return [...seen.values()];
}

/** Rewrite [[Old]] / [[Old|alias]] / [[Old#h]] to point to a new title (case-insensitive). */
export function renameWikiLinks(body: string, oldTitle: string, newTitle: string): string {
  const oldKey = titleKey(oldTitle);
  const masked = maskCode(body);
  let result = '';
  let last = 0;
  for (const m of masked.matchAll(WIKI_LINK_RE)) {
    if (titleKey(m[1]) !== oldKey) continue;
    const index = m.index ?? 0;
    const heading = m[2] !== undefined ? `#${m[2]}` : '';
    const alias = m[3] !== undefined ? `|${m[3]}` : '';
    result += body.slice(last, index) + `[[${newTitle}${heading}${alias}]]`;
    last = index + m[0].length;
  }
  return last === 0 ? body : result + body.slice(last);
}

const TAG_RE = /(^|[\s(\[{,;])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;

/** Normalise a tag: no leading '#', NFC, lowercase, spaces → '-'. Returns '' if invalid. */
export function normalizeTag(tag: string): string {
  const t = nfc(tag)
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_\-/]/gu, '')
    .replace(/^[-/]+|[-/]+$/g, '');
  return /^\d*$/.test(t) ? '' : t;
}

export function normalizeTags(tags: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const tag of tags) {
    const t = normalizeTag(tag);
    if (t) out.add(t);
  }
  return [...out];
}

/** Inline #tags in a body (outside code). Pure numbers like #1 are not tags. */
export function parseInlineTags(body: string): string[] {
  const masked = maskCode(body);
  return normalizeTags([...masked.matchAll(TAG_RE)].map((m) => m[2]));
}

/** Explicit tags plus inline body #tags. */
export function allTags(item: { tags: string[]; body: string }): string[] {
  return normalizeTags([...item.tags, ...parseInlineTags(item.body)]);
}

/** Split a captured line into a clean title and the #tags written in it. */
export function extractTitleTags(text: string): { title: string; tags: string[] } {
  const tags = parseInlineTags(text);
  const title = cleanTitle(text.replace(TAG_RE, (_m, pre: string) => pre));
  return { title, tags };
}

const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * Turn a title into a safe file name (without extension) for Windows, macOS
 * and Linux. Keeps ä/ö/å and other letters; replaces characters that are
 * illegal in file names or special in wiki links.
 */
export function safeFileName(title: string, maxLength = 100): string {
  let name = cleanTitle(title)
    .replace(/[\\/:*?"<>|#^\[\]]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...name];
  if (chars.length > maxLength) name = chars.slice(0, maxLength).join('').trim();
  name = name.replace(/[. ]+$/, '').replace(/^\.+/, '');
  if (!name) return 'Untitled';
  if (RESERVED_NAMES.test(name)) name += '_';
  return name;
}

/** First line of a text as a title (shortened at a word boundary), rest as body. */
export function splitCapture(text: string, maxTitle = 120): { title: string; body: string } {
  const trimmed = nfc(text).replace(/\r\n/g, '\n').trim();
  const newline = trimmed.indexOf('\n');
  const firstLine = (newline === -1 ? trimmed : trimmed.slice(0, newline)).trim();
  let rest = newline === -1 ? '' : trimmed.slice(newline + 1).trim();
  let title = firstLine;
  if ([...title].length > maxTitle) {
    const cut = [...title].slice(0, maxTitle).join('');
    const space = cut.lastIndexOf(' ');
    title = (space > maxTitle / 2 ? cut.slice(0, space) : cut).trim() + '…';
    rest = firstLine + (rest ? '\n\n' + rest : '');
  }
  return { title, body: rest };
}
