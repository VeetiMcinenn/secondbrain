// Search queries: free text plus filters, written in English or Finnish.
//
//   words              every word must appear (as a word or word start)
//   "exact phrase"     the words in this order
//   -word  -"phrase"   must not appear
//   type:task          tyyppi:tehtävä        (note, task, event, project, …)
//   #koulu  tag:koulu  tagi:koulu            -#old leaves a tag out
//   is:open            on:avoin              (open, done, overdue, inbox, recurring)
//   date:>=15.12.      pvm:<pe               due date or start; also week, month,
//                                            2026-12, 7.12..20.12., today, +3 …
//   created:… luotu:…  updated:… muokattu:…
//   link:Matti  [[Matti]]  linkki:…          linked to or from that item
//   in:DSA      kuuluu:DSA                   belongs to it (directly or deeper)
//
// Text matching itself is done by the storage layer (SQLite FTS5); this
// module parses queries and applies the filters.
import { parseDateInput } from './dateinput.ts';
import { isOverdue } from './tasks.ts';
import { allTags, nfc, normalizeTag } from './text.ts';
import { addDays, addMonths, daysInMonth, isDate, msToLocal, startOfWeek } from './time.ts';
import { CLOSED_STATUSES, statusesFor, type Item, type ItemType } from './types.ts';

export type IsFilter = 'open' | 'done' | 'overdue' | 'inbox' | 'recurring';
export type DateField = 'date' | 'created' | 'updated';

export interface DateRange {
  field: DateField;
  /** Inclusive local dates; null means open-ended. */
  from: string | null;
  to: string | null;
}

export interface SearchQuery {
  /** Words, matched as words or word starts. */
  terms: string[];
  phrases: string[];
  /** Words or phrases that must not appear. */
  exclude: string[];
  types: ItemType[];
  notTypes: ItemType[];
  tags: string[];
  notTags: string[];
  is: IsFilter[];
  notIs: IsFilter[];
  /** Titles of items the results must be linked to or from. */
  links: string[];
  /** Titles of items the results must belong to. */
  within: string[];
  dates: DateRange[];
  /** Parts of the query that were not understood (shown to the user). */
  warnings: string[];
}

const KEYS: Record<string, 'type' | 'tag' | 'is' | 'link' | 'in' | DateField> = {
  type: 'type',
  tyyppi: 'type',
  tag: 'tag',
  tagi: 'tag',
  tunniste: 'tag',
  is: 'is',
  on: 'is',
  link: 'link',
  links: 'link',
  linkki: 'link',
  in: 'in',
  kuuluu: 'in',
  date: 'date',
  due: 'date',
  pvm: 'date',
  päivä: 'date',
  created: 'created',
  luotu: 'created',
  updated: 'updated',
  muokattu: 'updated',
};

const TYPE_ALIASES: Record<string, ItemType> = {
  note: 'note', notes: 'note', muistiinpano: 'note', muistiinpanot: 'note',
  task: 'task', tasks: 'task', todo: 'task', tehtävä: 'task', tehtävät: 'task',
  event: 'event', events: 'event', tapahtuma: 'event', tapahtumat: 'event',
  project: 'project', projects: 'project', projekti: 'project', projektit: 'project',
  person: 'person', people: 'person', henkilö: 'person', henkilöt: 'person',
  resource: 'resource', resources: 'resource', lähde: 'resource', lähteet: 'resource',
  journal: 'journal', päiväkirja: 'journal',
  course: 'course', courses: 'course', kurssi: 'course', kurssit: 'course',
  period: 'period', periods: 'period', jakso: 'period', jaksot: 'period',
};

const IS_ALIASES: Record<string, IsFilter> = {
  open: 'open', avoin: 'open', avoimet: 'open',
  done: 'done', valmis: 'done', valmiit: 'done', tehty: 'done',
  overdue: 'overdue', late: 'overdue', myöhässä: 'overdue',
  inbox: 'inbox', saapuneet: 'inbox',
  recurring: 'recurring', repeating: 'recurring', toistuva: 'recurring', toistuvat: 'recurring',
};

export type FilterKey = (typeof KEYS)[string];

export interface QueryToken {
  neg: boolean;
  /** Canonical key ("type", "tag", …); "#tag" counts as tag. Null for words. */
  key: FilterKey | null;
  value: string;
  quoted: boolean;
  /** Where the token is in the (NFC-normalised) query text. */
  start: number;
  end: number;
}

/** Split a query into words, phrases and key:value filters. */
export function tokenizeQuery(text: string): QueryToken[] {
  const s = nfc(text);
  const out: QueryToken[] = [];
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i++;
      continue;
    }
    const start = i;
    let neg = false;
    if (s[i] === '-' && i + 1 < s.length && !/\s/.test(s[i + 1])) {
      neg = true;
      i++;
    }
    let key: FilterKey | null = null;
    const m = /^([\p{L}]+):(?=\S)/u.exec(s.slice(i));
    if (m && KEYS[m[1].toLowerCase()]) {
      key = KEYS[m[1].toLowerCase()];
      i += m[0].length;
    }
    if (s[i] === '"') {
      const end = s.indexOf('"', i + 1);
      const next = end === -1 ? s.length : end + 1;
      out.push({ neg, key, value: s.slice(i + 1, end === -1 ? s.length : end).trim(), quoted: true, start, end: next });
      i = next;
    } else if (s.startsWith('[[', i)) {
      const end = s.indexOf(']]', i + 2);
      const next = end === -1 ? s.length : end + 2;
      out.push({ neg, key: key ?? 'link', value: s.slice(i + 2, end === -1 ? s.length : end).trim(), quoted: true, start, end: next });
      i = next;
    } else {
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j++;
      const value = s.slice(i, j);
      if (!key && value.length > 1 && value.startsWith('#')) {
        out.push({ neg, key: 'tag', value: value.slice(1), quoted: false, start, end: j });
      } else {
        out.push({ neg, key, value, quoted: false, start, end: j });
      }
      i = j;
    }
  }
  return out;
}

/** The English name for a type or is: value written in either language. */
export function canonicalValue(key: FilterKey, value: string): string {
  const v = value.toLowerCase();
  if (key === 'type') return TYPE_ALIASES[v] ?? v;
  if (key === 'is') return IS_ALIASES[v] ?? v;
  if (key === 'tag') return normalizeTag(value.replace(/^#/, ''));
  return value;
}

function dateValue(text: string, today: string): string | null {
  if (isDate(text)) return text;
  return parseDateInput(text, today)?.date ?? null;
}

/** "week", "2026-12", "7.12..20.12.", ">=pe", "today" … → an inclusive range. */
export function parseDateRange(value: string, today: string): { from: string | null; to: string | null } | null {
  const v = value.toLowerCase();
  if (v === 'week' || v === 'viikko') return { from: startOfWeek(today), to: addDays(startOfWeek(today), 6) };
  if (v === 'month' || v === 'kuukausi') {
    const first = `${today.slice(0, 8)}01`;
    return { from: first, to: addDays(addMonths(first, 1), -1) };
  }
  if (/^\d{4}$/.test(v)) return { from: `${v}-01-01`, to: `${v}-12-31` };
  if (/^\d{4}-\d{2}$/.test(v)) {
    const [y, m] = v.split('-').map(Number);
    if (m < 1 || m > 12) return null;
    return { from: `${v}-01`, to: `${v}-${String(daysInMonth(y, m)).padStart(2, '0')}` };
  }
  const range = /^(.+?)\.\.(.+)$/.exec(v);
  if (range) {
    const from = dateValue(range[1], today);
    const to = dateValue(range[2], today);
    return from && to ? { from, to } : null;
  }
  const cmp = /^(<=|>=|<|>|=)(.+)$/.exec(v);
  if (cmp) {
    const date = dateValue(cmp[2], today);
    if (!date) return null;
    switch (cmp[1]) {
      case '<':
        return { from: null, to: addDays(date, -1) };
      case '<=':
        return { from: null, to: date };
      case '>':
        return { from: addDays(date, 1), to: null };
      case '>=':
        return { from: date, to: null };
      default:
        return { from: date, to: date };
    }
  }
  const date = dateValue(v, today);
  return date ? { from: date, to: date } : null;
}

export function parseSearchQuery(text: string, today: string): SearchQuery {
  const q: SearchQuery = {
    terms: [], phrases: [], exclude: [], types: [], notTypes: [], tags: [], notTags: [],
    is: [], notIs: [], links: [], within: [], dates: [], warnings: [],
  };
  for (const token of tokenizeQuery(text)) {
    const { neg, key, value } = token;
    if (!value) continue;
    switch (key) {
      case null:
        if (neg) q.exclude.push(value);
        else if (token.quoted) q.phrases.push(value);
        else if (/[\p{L}\p{N}]/u.test(value)) q.terms.push(value);
        break;
      case 'type': {
        const type = TYPE_ALIASES[value.toLowerCase()];
        if (type) (neg ? q.notTypes : q.types).push(type);
        else q.warnings.push(`type:${value}`);
        break;
      }
      case 'tag':
        (neg ? q.notTags : q.tags).push(normalizeTag(value.replace(/^#/, '')));
        break;
      case 'is': {
        const is = IS_ALIASES[value.toLowerCase()];
        if (is) (neg ? q.notIs : q.is).push(is);
        else q.warnings.push(`is:${value}`);
        break;
      }
      case 'link':
        q.links.push(value);
        break;
      case 'in':
        q.within.push(value);
        break;
      default: {
        const range = parseDateRange(value, today);
        if (range) q.dates.push({ field: key as DateField, ...range });
        else q.warnings.push(`${key}:${value}`);
      }
    }
  }
  return q;
}

/** True when the query needs the full-text index (it has words or phrases). */
export function hasText(q: SearchQuery): boolean {
  return q.terms.length > 0 || q.phrases.length > 0;
}

/** An FTS5 MATCH expression for the words and phrases (words match as prefixes). */
export function ftsQuery(q: SearchQuery): string {
  const quote = (s: string): string => `"${s.replaceAll('"', '""')}"`;
  return [...q.terms.map((t) => `${quote(t)}*`), ...q.phrases.filter((p) => /[\p{L}\p{N}]/u.test(p)).map(quote)].join(' AND ');
}

/**
 * A query for the trigram index: every word and phrase as a substring. Empty
 * when a word is shorter than three letters (too short to find inside words).
 */
export function trigramQuery(q: SearchQuery): string {
  const parts = [...q.terms, ...q.phrases].map((p) => p.trim()).filter((p) => /[\p{L}\p{N}]/u.test(p));
  if (parts.length === 0 || parts.some((p) => [...p].length < 3)) return '';
  return parts.map((p) => `"${p.replaceAll('"', '""')}"`).join(' AND ');
}

/** What the filters need to know about the rest of the data. */
export interface SearchContext {
  today: string;
  tz: string;
  /** Current local date-time, for overdue due times. */
  nowLocal?: string;
  /** Items whose title matches (exactly, else as a prefix). */
  idsByTitle: (title: string) => string[];
  /** Items linked to or from an item, in any direction and link type. */
  neighbours: (id: string) => Iterable<string>;
  parentOf: (id: string) => string | null;
}

const lower = (text: string): string => nfc(text).toLowerCase();

function isMatch(item: Item, filter: IsFilter, ctx: SearchContext): boolean {
  switch (filter) {
    case 'open':
      return statusesFor(item.type).length > 0 && !CLOSED_STATUSES.has(item.status ?? '');
    case 'done':
      return CLOSED_STATUSES.has(item.status ?? '');
    case 'overdue':
      return isOverdue(item, ctx.today, ctx.nowLocal);
    case 'inbox':
      return item.inbox;
    case 'recurring':
      return !!item.rrule;
  }
}

function dateOf(item: Item, field: DateField, tz: string): string | null {
  if (field === 'date') return (item.due ?? item.start)?.slice(0, 10) ?? null;
  return msToLocal(field === 'created' ? item.createdAt : item.updatedAt, tz).slice(0, 10);
}

/** A predicate for everything in the query except the free text. */
export function makeFilter(q: SearchQuery, ctx: SearchContext): (item: Item) => boolean {
  const linked = q.links.map((title) => {
    const set = new Set<string>();
    for (const id of ctx.idsByTitle(title)) for (const n of ctx.neighbours(id)) set.add(n);
    return set;
  });
  const within = q.within.map((title) => new Set(ctx.idsByTitle(title)));
  const excluded = q.exclude.map(lower);
  const belongsTo = (item: Item, ids: Set<string>): boolean => {
    let parent = item.parentId;
    for (let depth = 0; parent && depth < 20; depth++) {
      if (ids.has(parent)) return true;
      parent = ctx.parentOf(parent);
    }
    return false;
  };
  return (item) => {
    if (item.deletedAt) return false;
    if (q.types.length && !q.types.includes(item.type)) return false;
    if (q.notTypes.includes(item.type)) return false;
    if (q.tags.length || q.notTags.length) {
      const tags = allTags(item);
      if (!q.tags.every((t) => tags.includes(t)) || q.notTags.some((t) => tags.includes(t))) return false;
    }
    if (!q.is.every((f) => isMatch(item, f, ctx)) || q.notIs.some((f) => isMatch(item, f, ctx))) return false;
    if (!linked.every((set) => set.has(item.id))) return false;
    if (!within.every((ids) => belongsTo(item, ids))) return false;
    for (const range of q.dates) {
      const date = dateOf(item, range.field, ctx.tz);
      if (!date || (range.from && date < range.from) || (range.to && date > range.to)) return false;
    }
    if (excluded.length) {
      const text = lower(`${item.title}\n${item.body}`);
      if (excluded.some((x) => text.includes(x))) return false;
    }
    return true;
  };
}

/** Rank by title: exact match, then title starting with the words, then containing them. */
export function titleBoost(title: string, q: SearchQuery): number {
  if (!hasText(q)) return 0;
  const t = lower(title);
  const words = [...q.terms, ...q.phrases].map(lower);
  const joined = words.join(' ');
  if (t === joined) return 3;
  if (t.startsWith(joined)) return 2;
  return words.every((w) => t.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(w))) ? 1 : 0;
}
