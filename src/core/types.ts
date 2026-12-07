// The unified data model. Everything you capture is an Item; items are
// connected by typed Links. This module is pure (no I/O) and is shared by the
// server, the storage layer and the web app.

export const ITEM_TYPES = [
  'note',
  'task',
  'event',
  'project',
  'person',
  'resource',
  'journal',
  'course',
  'period',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** Allowed statuses per type; types not listed here have no status. */
export const STATUSES = {
  task: ['todo', 'doing', 'waiting', 'done', 'cancelled'],
  project: ['active', 'paused', 'done'],
  course: ['planned', 'active', 'done'],
} as const satisfies Partial<Record<ItemType, readonly string[]>>;

export const DEFAULT_STATUS: Partial<Record<ItemType, string>> = {
  task: 'todo',
  project: 'active',
  course: 'active',
};

/** Statuses that mean "finished"; completedAt is set when an item enters one. */
export const CLOSED_STATUSES: ReadonlySet<string> = new Set(['done', 'cancelled']);

/**
 * Built-in link types. Custom types (any lowercase word) are allowed too.
 * - mention: written as [[Title]] in the body; maintained automatically
 * - parent:  belongs to (subtask → task, task → project/course, course → period)
 * - related: a manual "see also" connection
 */
export const LINK_TYPES = ['mention', 'parent', 'related'] as const;
export const LINK_TYPE_RE = /^[a-z][a-z0-9_-]{0,31}$/;

/** Priority: 0 = none, 1 = low, 2 = medium, 3 = high. */
export const PRIORITIES = [0, 1, 2, 3] as const;

export interface Item {
  id: string;
  type: ItemType;
  title: string;
  /** Markdown. Stored in the item's .md file; [[wiki links]] and #tags are parsed from it. */
  body: string;
  status: string | null;
  priority: number;
  /** Deadline: 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:mm' (local time in the home zone). */
  due: string | null;
  /** Start/end: events, task time blocks, study periods, journal date. Same formats as due. */
  start: string | null;
  end: string | null;
  /** Recurrence as an RFC 5545 RRULE value, e.g. 'FREQ=WEEKLY;BYDAY=MO,WE'. */
  rrule: string | null;
  /** Skipped occurrences of a recurring item (local start values). */
  exdates: string[];
  /** Reminder offsets in minutes before the start (events) or due time (tasks). */
  reminders: number[];
  /** Captured but not yet filed. */
  inbox: boolean;
  /** Explicit tags. Inline #tags in the body are derived (see allTags). */
  tags: string[];
  /** Type-specific extras: url, location, code, credits, color, email, ... */
  props: Record<string, unknown>;
  /** Target of this item's 'parent' link, if resolved. */
  parentId: string | null;
  /** UTC ISO timestamps. */
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  deletedAt: string | null;
}

export interface Link {
  sourceId: string;
  type: string;
  /** null while the target does not exist yet (a "ghost" link). */
  targetId: string | null;
  /** The title as written; used to resolve ghost links when the item appears. */
  targetTitle: string;
}

/** Fields accepted when creating an item. */
export interface ItemInput {
  id?: string;
  type?: ItemType;
  title?: string;
  body?: string;
  status?: string | null;
  priority?: number;
  due?: string | null;
  start?: string | null;
  end?: string | null;
  rrule?: string | null;
  exdates?: string[];
  reminders?: number[];
  inbox?: boolean;
  tags?: string[];
  props?: Record<string, unknown>;
  /** Parent by id or by title (title creates a ghost link if it doesn't exist yet). */
  parentId?: string | null;
  parentTitle?: string | null;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
}

export type ItemPatch = Omit<ItemInput, 'id' | 'createdAt'>;

export function isItemType(value: unknown): value is ItemType {
  return typeof value === 'string' && (ITEM_TYPES as readonly string[]).includes(value);
}

export function statusesFor(type: ItemType): readonly string[] {
  return (STATUSES as Partial<Record<ItemType, readonly string[]>>)[type] ?? [];
}

export function isOpenTask(item: Item): boolean {
  return item.type === 'task' && !item.deletedAt && !CLOSED_STATUSES.has(item.status ?? '');
}
