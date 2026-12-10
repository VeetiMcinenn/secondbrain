// Validation and normalisation of item fields. Used by the storage layer for
// every create/update and by the web app for optimistic updates, so both
// sides agree on the result.
import { parseRRule } from './recurrence.ts';
import { cleanTitle, nfc, normalizeTags } from './text.ts';
import { isDate, isLocal, localToMs } from './time.ts';
import {
  CLOSED_STATUSES,
  DEFAULT_STATUS,
  isItemType,
  statusesFor,
  type Item,
  type ItemInput,
  type ItemPatch,
  type ItemType,
} from './types.ts';

export class ValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(`${field}: ${message}`);
    this.name = 'ValidationError';
    this.field = field;
  }
}

const MAX_REMINDER = 60 * 24 * 28;

function checkLocal(field: string, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!isLocal(value)) throw new ValidationError(field, `expected YYYY-MM-DD or YYYY-MM-DDTHH:mm, got ${JSON.stringify(value)}`);
  return value;
}

function checkStatus(type: ItemType, value: unknown): string | null {
  if (value !== null && value !== undefined && typeof value !== 'string') throw new ValidationError('status', 'expected text');
  const allowed = statusesFor(type);
  if (allowed.length === 0) return null;
  if (value === null || value === undefined || value === '') return DEFAULT_STATUS[type] ?? allowed[0];
  if (!allowed.includes(value)) {
    throw new ValidationError('status', `"${String(value)}" is not valid for a ${type} (use ${allowed.join(', ')})`);
  }
  return value;
}

function checkPriority(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 3) {
    throw new ValidationError('priority', 'expected an integer 0–3');
  }
  return value;
}

export function checkRRule(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') throw new ValidationError('rrule', 'expected a string');
  const rule = value.trim().replace(/^RRULE:/i, '').toUpperCase();
  try {
    parseRRule(rule);
  } catch (err) {
    throw new ValidationError('rrule', `unsupported recurrence rule "${value}" (${(err as Error).message})`);
  }
  return rule;
}

function checkReminders(value: unknown): number[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError('reminders', 'expected a list of minutes');
  const out = new Set<number>();
  for (const v of value) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_REMINDER) {
      throw new ValidationError('reminders', `invalid reminder offset ${JSON.stringify(v)}`);
    }
    out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

function checkExdates(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError('exdates', 'expected a list of dates');
  return [...new Set(value.map((v) => checkLocal('exdates', v)).filter((v): v is string => v !== null))].sort();
}

function checkProps(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('props', 'expected an object');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = typeof v === 'string' ? nfc(v) : v;
  }
  return JSON.parse(JSON.stringify(out));
}

function checkTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError('tags', 'expected a list');
  if (!value.every((v) => typeof v === 'string')) throw new ValidationError('tags', 'expected a list of text');
  return normalizeTags(value);
}

function checkInbox(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') throw new ValidationError('inbox', 'expected true or false');
  return value;
}

function checkTitle(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ValidationError('title', 'expected text');
  return cleanTitle(value);
}

/** The parent is resolved by the store; only the types are checked here. */
function checkParentFields(input: { parentId?: unknown; parentTitle?: unknown }): void {
  for (const field of ['parentId', 'parentTitle'] as const) {
    const value = input[field];
    if (value !== undefined && value !== null && typeof value !== 'string') throw new ValidationError(field, 'expected text');
  }
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * A timestamp (createdAt, updatedAt, completedAt) from trusted input such as
 * a vault file or an import, as UTC ISO. Anything that is not a valid ISO
 * instant falls back, so a hand-typed value cannot break exports. The API
 * never passes client values here (the server sets these fields).
 */
export function checkInstant(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !ISO_INSTANT.test(value)) return fallback;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function checkRange(start: string | null, end: string | null): void {
  if (end === null) return;
  if (start === null) throw new ValidationError('end', 'an end needs a start');
  if (isDate(start) !== isDate(end)) throw new ValidationError('end', 'start and end must both be dates or both date-times');
  if (localToMs(end) < localToMs(start)) throw new ValidationError('end', 'end is before start');
}

function cleanBody(body: unknown): string {
  if (body === undefined || body === null) return '';
  if (typeof body !== 'string') throw new ValidationError('body', 'expected text');
  return nfc(body).replace(/\r\n?/g, '\n');
}

function defaultTitle(type: ItemType, start: string | null): string {
  if (type === 'journal' && start) return start.slice(0, 10);
  return 'Untitled';
}

/** Build a complete, validated item from creation input. parentId is resolved by the store. */
export function buildItem(input: ItemInput, id: string, now: string): Item {
  const type = input.type ?? 'note';
  if (!isItemType(type)) throw new ValidationError('type', `unknown item type "${String(type)}"`);
  const start = checkLocal('start', input.start);
  const end = checkLocal('end', input.end);
  checkRange(start, end);
  const status = checkStatus(type, input.status);
  const closed = status !== null && CLOSED_STATUSES.has(status);
  checkParentFields(input);
  const title = checkTitle(input.title) || defaultTitle(type, start);
  const createdAt = checkInstant(input.createdAt, now);
  return {
    id,
    type,
    title: type === 'journal' && start ? start.slice(0, 10) : title,
    body: cleanBody(input.body),
    status,
    priority: checkPriority(input.priority),
    due: checkLocal('due', input.due),
    start,
    end,
    rrule: checkRRule(input.rrule),
    exdates: checkExdates(input.exdates),
    reminders: checkReminders(input.reminders),
    inbox: checkInbox(input.inbox),
    tags: checkTags(input.tags),
    props: checkProps(input.props),
    parentId: null,
    createdAt,
    updatedAt: checkInstant(input.updatedAt, createdAt),
    completedAt: closed ? checkInstant(input.completedAt, now) : null,
    deletedAt: null,
  };
}

/** Apply a patch to an item, returning a new validated item (parentId untouched). */
export function applyPatch(item: Item, patch: ItemPatch, now: string): Item {
  const has = (key: keyof ItemPatch): boolean => Object.prototype.hasOwnProperty.call(patch, key) && patch[key] !== undefined;
  const type = has('type') ? patch.type! : item.type;
  if (!isItemType(type)) throw new ValidationError('type', `unknown item type "${String(type)}"`);
  const typeChanged = type !== item.type;
  const start = has('start') ? checkLocal('start', patch.start) : item.start;
  const end = has('end') ? checkLocal('end', patch.end) : item.end;
  checkRange(start, end);
  const status = has('status')
    ? checkStatus(type, patch.status)
    : typeChanged
      ? checkStatus(type, statusesFor(type).includes(item.status ?? '') ? item.status : null)
      : item.status;
  const wasClosed = item.status !== null && CLOSED_STATUSES.has(item.status);
  const isClosed = status !== null && CLOSED_STATUSES.has(status);
  let completedAt = item.completedAt;
  if (isClosed && !wasClosed) completedAt = checkInstant(patch.completedAt, now);
  if (!isClosed) completedAt = null;
  checkParentFields(patch);
  let title = has('title') ? checkTitle(patch.title) || item.title : item.title;
  if (type === 'journal' && start) title = start.slice(0, 10);
  return {
    ...item,
    type,
    title,
    body: has('body') ? cleanBody(patch.body) : item.body,
    status,
    priority: has('priority') ? checkPriority(patch.priority) : item.priority,
    due: has('due') ? checkLocal('due', patch.due) : item.due,
    start,
    end,
    rrule: has('rrule') ? checkRRule(patch.rrule) : item.rrule,
    exdates: has('exdates') ? checkExdates(patch.exdates) : item.exdates,
    reminders: has('reminders') ? checkReminders(patch.reminders) : item.reminders,
    inbox: has('inbox') ? checkInbox(patch.inbox) : item.inbox,
    tags: has('tags') ? checkTags(patch.tags) : item.tags,
    props: has('props') ? checkProps(patch.props) : item.props,
    updatedAt: checkInstant(patch.updatedAt, now),
    completedAt,
  };
}

/** True when the patch changes nothing that is stored. */
export function sameContent(a: Item, b: Item): boolean {
  const strip = (i: Item) => ({ ...i, updatedAt: '', createdAt: '' });
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}
