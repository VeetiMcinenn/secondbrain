// Calendar data for the views: which items show on which days, how timed
// entries share a day column, and what a drag-and-drop does to an item.
// Pure functions, unit-tested without a browser.
import { lastDay, occurrencesBetween, pinRRule, shiftRRule } from '../../core/recurrence.ts';
import { isOpen } from '../../core/tasks.ts';
import { addDays, addMinutesLocal, diffDays, minutesBetween } from '../../core/time.ts';
import type { Item, ItemInput, ItemPatch } from '../../core/types.ts';

/**
 * event: an event occurrence · due: a task on its due date (or due time) ·
 * block: time reserved for a task · deadline: a project or course deadline
 */
export type EntryKind = 'event' | 'due' | 'block' | 'deadline';

export interface CalEntry {
  /** Unique per entry (an item can appear several times). */
  uid: string;
  item: Item;
  kind: EntryKind;
  /** Local date (all-day entries) or date-time. */
  start: string;
  /** All-day entries: the last day (inclusive). Timed entries: the local end. */
  end: string;
  allDay: boolean;
  /** The occurrence as its rule generates it; exdates refer to this. */
  key: string;
  recurring: boolean;
  /** A later occurrence of a recurring task: shown, but not movable or completable. */
  ghost: boolean;
  done: boolean;
  /** Set for events from a read-only calendar subscription (not items: cannot be moved or edited). */
  external?: { calendar: string; name: string; color: string };
}

export const DEFAULT_EVENT_MINUTES = 60;
/** Height given to a task due at a time, so it can be seen and dragged on the grid. */
export const TASK_MARK_MINUTES = 30;
export const SNAP_MINUTES = 15;

const pad = (n: number): string => String(n).padStart(2, '0');
export const hhmm = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
export const minutesOfDay = (local: string): number => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
export const snap = (minutes: number, step = SNAP_MINUTES): number => Math.max(0, Math.min(1440 - step, Math.round(minutes / step) * step));

export function compareEntries(a: CalEntry, b: CalEntry): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  if (a.start !== b.start) return a.start < b.start ? -1 : 1;
  if (a.end !== b.end) return a.end > b.end ? -1 : 1;
  return a.item.title.localeCompare(b.item.title, 'fi');
}

/** Everything that appears on the calendar between two dates (inclusive). */
export function calendarEntries(items: Iterable<Item>, from: string, to: string, tz: string): CalEntry[] {
  const out: CalEntry[] = [];
  const inRange = (date: string): boolean => date >= from && date <= to;
  for (const item of items) {
    if (item.deletedAt) continue;
    if (item.type === 'event' && item.start) {
      const series = { start: item.start, end: item.end, rrule: item.rrule, exdates: item.exdates };
      for (const occ of occurrencesBetween(series, from, to, tz)) {
        const allDay = occ.start.length <= 10;
        const end = allDay
          ? (occ.end ?? occ.start).slice(0, 10)
          : occ.end && occ.end > occ.start
            ? occ.end
            : addMinutesLocal(occ.start, DEFAULT_EVENT_MINUTES, tz);
        out.push({ uid: `${item.id}|e|${occ.key}`, item, kind: 'event', start: occ.start, end, allDay, key: occ.key, recurring: !!item.rrule, ghost: false, done: false });
      }
    } else if (item.type === 'task') {
      const done = !isOpen(item);
      const block = item.start && item.start.length > 10 ? item.start : null;
      if (block) {
        const end = item.end && item.end > block ? item.end : addMinutesLocal(block, DEFAULT_EVENT_MINUTES, tz);
        if (block.slice(0, 10) <= to && lastDay({ start: block, end }) >= from) {
          out.push({ uid: `${item.id}|b`, item, kind: 'block', start: block, end, allDay: false, key: block, recurring: !!item.rrule, ghost: false, done });
        }
      }
      if (item.due) {
        const occs =
          item.rrule && !done
            ? occurrencesBetween({ start: item.due, end: null, rrule: item.rrule, exdates: item.exdates }, from, to, tz)
            : inRange(item.due.slice(0, 10))
              ? [{ key: item.due, start: item.due }]
              : [];
        for (const occ of occs) {
          const ghost = occ.key !== item.due;
          // A task with time reserved on its due day shows once, as the block.
          if (!ghost && block && block.slice(0, 10) === item.due.slice(0, 10)) continue;
          const allDay = occ.start.length <= 10;
          const end = allDay ? occ.start : addMinutesLocal(occ.start, TASK_MARK_MINUTES, tz);
          out.push({ uid: `${item.id}|d|${occ.key}`, item, kind: 'due', start: occ.start, end, allDay, key: occ.key, recurring: !!item.rrule, ghost, done });
        }
      }
    } else if ((item.type === 'project' || item.type === 'course') && item.due && isOpen(item) && inRange(item.due.slice(0, 10))) {
      const date = item.due.slice(0, 10);
      out.push({ uid: `${item.id}|p`, item, kind: 'deadline', start: date, end: date, allDay: true, key: date, recurring: false, ghost: false, done: false });
    }
  }
  return out.sort(compareEntries);
}

/** Does the entry show on this day? */
export function coversDay(entry: CalEntry, date: string): boolean {
  return entry.start.slice(0, 10) <= date && (entry.allDay ? entry.end : lastDay(entry)) >= date;
}

export interface Placed {
  entry: CalEntry;
  /** Minutes after midnight. */
  top: number;
  bottom: number;
  /** Column within its group of overlapping entries, and the group's width in columns. */
  col: number;
  cols: number;
}

/** Timed entries of one day as minute ranges; overlapping entries sit side by side. */
export function layoutDay(entries: CalEntry[], date: string): Placed[] {
  const placed: Placed[] = entries
    .filter((e) => !e.allDay && coversDay(e, date))
    .map((entry) => {
      const top = entry.start.slice(0, 10) < date ? 0 : minutesOfDay(entry.start);
      const bottom = entry.end.slice(0, 10) > date ? 1440 : minutesOfDay(entry.end);
      return { entry, top, bottom: Math.min(1440, Math.max(bottom, top + SNAP_MINUTES)), col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);

  let group: Placed[] = [];
  let groupEnd = -1;
  let columns: number[] = [];
  const closeGroup = () => {
    for (const p of group) p.cols = columns.length;
    group = [];
    columns = [];
    groupEnd = -1;
  };
  for (const p of placed) {
    if (group.length && p.top >= groupEnd) closeGroup();
    let col = columns.findIndex((end) => end <= p.top);
    if (col === -1) {
      col = columns.length;
      columns.push(p.bottom);
    } else columns[col] = p.bottom;
    p.col = col;
    group.push(p);
    groupEnd = Math.max(groupEnd, p.bottom);
  }
  if (group.length) closeGroup();
  return placed;
}

// ── Drag and drop ───────────────────────────────────────────────────

export interface DropTarget {
  date: string;
  /** Minutes after midnight when dropped on the time grid; null for a whole day. */
  minutes: number | null;
  /** Month view: change only the date and keep the time of day. */
  keepTime?: boolean;
}

/** For a repeating event: change only this occurrence, or the whole series. */
export type Scope = 'one' | 'all';

export interface Change {
  patch: ItemPatch;
  /** A new item to create (an occurrence split off from its series). */
  create?: ItemInput;
}

function targetStart(entry: CalEntry, target: DropTarget): string {
  if (target.minutes !== null) return `${target.date}T${hhmm(target.minutes)}`;
  if (target.keepTime && entry.key.length > 10) return `${target.date}${entry.key.slice(10)}`;
  return target.date;
}

/** Start and end after moving an entry to `start`, keeping its length. */
function moved(entry: CalEntry, start: string, tz: string): { start: string; end: string } {
  if (start.length <= 10) return { start, end: entry.allDay ? addDays(start, diffDays(entry.start, entry.end)) : start };
  if (entry.allDay) return { start, end: addMinutesLocal(start, DEFAULT_EVENT_MINUTES, tz) };
  return { start, end: addMinutesLocal(start, minutesBetween(entry.start, entry.end, tz), tz) };
}

/** An occurrence split off from its series, as a standalone event. */
function splitOff(item: Item, start: string, end: string): ItemInput {
  return { type: 'event', title: item.title, body: item.body, tags: item.tags, props: item.props, reminders: item.reminders, parentId: item.parentId, start, end };
}

/** What dropping an entry on a day or time does. Null when nothing changes. */
export function moveEntry(entry: CalEntry, target: DropTarget, tz: string, scope: Scope = 'all'): Change | null {
  const { item } = entry;
  if (entry.ghost) return null;
  const start = targetStart(entry, target);
  if (start === entry.key || start === entry.start) return null;
  switch (entry.kind) {
    case 'event': {
      const next = moved(entry, start, tz);
      if (!entry.recurring || !item.rrule || !item.start) return { patch: next };
      if (scope === 'one') return { patch: { exdates: [...item.exdates, entry.key] }, create: splitOff(item, next.start, next.end) };
      // Move the whole series by the same number of days, at the new time.
      const days = diffDays(entry.key.slice(0, 10), start.slice(0, 10));
      const time = start.slice(10);
      const first = moved(entry, addDays(item.start.slice(0, 10), days) + time, tz);
      let rrule: string;
      try {
        rrule = shiftRRule(item.rrule, days, first.start, tz);
      } catch {
        return null; // The moved pattern can't be written as a rule: leave the series as it is.
      }
      return {
        patch: {
          ...first,
          rrule,
          exdates: item.exdates.map((x) => addDays(x.slice(0, 10), days) + time),
        },
      };
    }
    case 'due': {
      const patch: ItemPatch = { due: start };
      // Postpone this occurrence only: the pattern keeps its usual day.
      if (item.rrule && item.due) patch.rrule = pinRRule(item.rrule, item.due, tz);
      return { patch };
    }
    case 'block':
      if (start.length > 10) return { patch: moved(entry, start, tz) };
      // Dropped on a whole day: drop the reserved time, due that day instead.
      return { patch: { start: null, end: null, due: start } };
    case 'deadline':
      return { patch: { due: start.slice(0, 10) } };
  }
}

/** Dragging the bottom edge of a timed entry to a new end time. */
export function resizeEntry(entry: CalEntry, date: string, endMinutes: number, tz: string, scope: Scope = 'all'): Change | null {
  if (entry.allDay || entry.ghost || entry.kind === 'due' || entry.kind === 'deadline') return null;
  let end = endMinutes >= 1440 ? `${addDays(date, 1)}T00:00` : `${date}T${hhmm(endMinutes)}`;
  const shortest = addMinutesLocal(entry.start, SNAP_MINUTES, tz);
  if (end < shortest) end = shortest;
  if (end === entry.end) return null;
  const { item } = entry;
  if (entry.kind === 'block' || !entry.recurring || !item.start) return { patch: { end } };
  if (scope === 'one') return { patch: { exdates: [...item.exdates, entry.key] }, create: splitOff(item, entry.start, end) };
  const days = diffDays(entry.key.slice(0, 10), end.slice(0, 10));
  return { patch: { end: addDays(item.start.slice(0, 10), days) + end.slice(10) } };
}

/** Dropping a task from the side list: reserve time on the grid, or make it due on a day. */
export function scheduleTask(task: Item, target: DropTarget, tz: string): ItemPatch {
  if (target.minutes === null) {
    const due = task.due && task.due.length > 10 ? `${target.date}${task.due.slice(10)}` : target.date;
    return task.rrule && task.due ? { due, rrule: pinRRule(task.rrule, task.due, tz) } : { due };
  }
  const start = `${target.date}T${hhmm(target.minutes)}`;
  const length = task.start && task.end && task.start.length > 10 ? Math.max(SNAP_MINUTES, minutesBetween(task.start, task.end, tz)) : DEFAULT_EVENT_MINUTES;
  return { start, end: addMinutesLocal(start, length, tz) };
}

/** Open tasks that could get time reserved in the shown range: overdue, due in the range, or undated. */
export function tasksToSchedule(items: Iterable<Item>, from: string, to: string, limit = 30): Item[] {
  const out: Item[] = [];
  for (const item of items) {
    if (item.type !== 'task' || !isOpen(item) || item.status === 'waiting' || item.inbox) continue;
    if (item.start && item.start.length > 10 && item.start.slice(0, 10) >= from) continue; // already has time reserved
    const due = item.due?.slice(0, 10);
    if (!due || due <= to) out.push(item);
  }
  return out
    .sort((a, b) => {
      const ad = a.due ?? '9999';
      const bd = b.due ?? '9999';
      return ad !== bd ? (ad < bd ? -1 : 1) : b.priority - a.priority;
    })
    .slice(0, limit);
}

/** Days of a view: 1 (day), 7 (week, Monday first) or the weeks covering a month. */
export function viewDays(view: 'day' | 'week' | 'month', date: string, weekStart: (d: string) => string): string[] {
  if (view === 'day') return [date];
  if (view === 'week') return Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i));
  const first = `${date.slice(0, 8)}01`;
  const start = weekStart(first);
  const nextMonth = addDays(first, 32).slice(0, 8) + '01';
  const weeks = Math.ceil(diffDays(start, nextMonth) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}
