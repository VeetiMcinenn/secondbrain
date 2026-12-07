// The human-readable file format: one markdown file per item, with YAML
// frontmatter holding the structured fields and [[wiki links]] to related
// items. Compatible with Obsidian and any text editor.
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isItemType, type Item, type ItemInput } from '../core/types.ts';
import { cleanTitle } from '../core/text.ts';

/** Links written into the frontmatter, by target title. Mentions live in the body. */
export interface FileLinks {
  parent: string | null;
  related: string[];
  /** Custom link types → target titles. */
  other: Record<string, string[]>;
}

export interface ParsedFile {
  id: string | null;
  /** Fields found in the frontmatter (only those present). */
  fields: ItemInput;
  title: string | null;
  links: FileLinks;
  body: string;
  hasFrontmatter: boolean;
  /** Set when the frontmatter could not be parsed; the body is still usable. */
  error: string | null;
}

const RESERVED = new Set([
  'id', 'type', 'title', 'status', 'priority', 'due', 'start', 'end', 'rrule', 'exdates', 'reminders',
  'inbox', 'tags', 'parent', 'related', 'links', 'created', 'updated', 'completed',
]);

const wiki = (title: string): string => `[[${title}]]`;

function unwiki(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^\s*\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|[^\[\]]*)?\]\]\s*$/.exec(value);
  const title = cleanTitle(m ? m[1] : value);
  return title || null;
}

function titles(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return list.map(unwiki).filter((t): t is string => t !== null);
}

export function itemToMarkdown(item: Item, links: FileLinks): string {
  const fm: Record<string, unknown> = { id: item.id, type: item.type, title: item.title };
  if (item.status) fm.status = item.status;
  if (item.priority) fm.priority = item.priority;
  if (item.due) fm.due = item.due;
  if (item.start) fm.start = item.start;
  if (item.end) fm.end = item.end;
  if (item.rrule) fm.rrule = item.rrule;
  if (item.exdates.length) fm.exdates = item.exdates;
  if (item.reminders.length) fm.reminders = item.reminders;
  if (item.inbox) fm.inbox = true;
  if (item.tags.length) fm.tags = item.tags;
  if (links.parent) fm.parent = wiki(links.parent);
  if (links.related.length) fm.related = links.related.map(wiki);
  const other = Object.entries(links.other).filter(([, list]) => list.length > 0);
  if (other.length) fm.links = Object.fromEntries(other.map(([type, list]) => [type, list.map(wiki)]));
  for (const [key, value] of Object.entries(item.props)) {
    if (!RESERVED.has(key)) fm[key] = value;
  }
  fm.created = item.createdAt;
  fm.updated = item.updatedAt;
  if (item.completedAt) fm.completed = item.completedAt;
  const yaml = stringifyYaml(fm, { lineWidth: 0 });
  return `---\n${yaml}---\n${item.body}`;
}

/** Split a file into frontmatter text and body. */
function splitFrontmatter(content: string): { yaml: string | null; body: string } {
  const text = content.replace(/^\uFEFF/, '');
  const m = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { yaml: null, body: text };
  return { yaml: m[1] ?? '', body: text.slice(m[0].length) };
}

export function parseMarkdown(content: string): ParsedFile {
  const { yaml, body } = splitFrontmatter(content);
  const result: ParsedFile = {
    id: null,
    fields: {},
    title: null,
    links: { parent: null, related: [], other: {} },
    body: body.replace(/\r\n?/g, '\n'),
    hasFrontmatter: yaml !== null,
    error: null,
  };
  if (yaml === null) return result;
  let fm: unknown;
  try {
    fm = parseYaml(yaml) ?? {};
  } catch (err) {
    result.error = (err as Error).message;
    return result;
  }
  if (typeof fm !== 'object' || fm === null || Array.isArray(fm)) {
    result.error = 'frontmatter is not a key/value map';
    return result;
  }
  const data = fm as Record<string, unknown>;
  const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
  const f = result.fields;
  if (typeof data.id === 'string') result.id = data.id;
  if (isItemType(data.type)) f.type = data.type;
  if (data.title !== undefined && data.title !== null) result.title = cleanTitle(String(data.title)) || null;
  if ('status' in data) f.status = str(data.status);
  if ('priority' in data) f.priority = data.priority === null ? 0 : Number(data.priority);
  if ('due' in data) f.due = str(data.due);
  if ('start' in data) f.start = str(data.start);
  if ('end' in data) f.end = str(data.end);
  if ('rrule' in data) f.rrule = str(data.rrule);
  if (Array.isArray(data.exdates)) f.exdates = data.exdates.map(String);
  if (Array.isArray(data.reminders)) f.reminders = data.reminders.map(Number);
  if ('inbox' in data) f.inbox = data.inbox === true;
  if ('tags' in data) {
    f.tags = Array.isArray(data.tags) ? data.tags.map(String) : typeof data.tags === 'string' ? data.tags.split(/[,\s]+/) : [];
  }
  if (typeof data.created === 'string') f.createdAt = data.created;
  if (typeof data.updated === 'string') f.updatedAt = data.updated;
  if (typeof data.completed === 'string') f.completedAt = data.completed;
  result.links.parent = unwiki(data.parent);
  result.links.related = titles(data.related);
  if (data.links && typeof data.links === 'object' && !Array.isArray(data.links)) {
    for (const [type, list] of Object.entries(data.links as Record<string, unknown>)) {
      result.links.other[type] = titles(list);
    }
  }
  const props: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!RESERVED.has(key) && value !== null && value !== undefined) props[key] = value;
  }
  f.props = props;
  return result;
}
