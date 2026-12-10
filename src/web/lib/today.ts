// The Today page's data, as pure functions: the day as one timeline (events,
// time reserved for tasks and HSL trips in time order, with clashes and free
// time marked), the single task list beside it, and the page layout each
// device remembers (which sections show, in what order). A task due at a time
// is a deadline, not an appointment: it stays in the task list.
import type { Trip } from '../../core/commute.ts';
import type { DayPlan } from '../../core/tasks.ts';
import { DEFAULT_TZ, minutesBetween } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { compareEntries, coversDay, type CalEntry } from './calendar.ts';

/** Gaps this long between things to do are shown as free time. */
export const FREE_MINUTES = 60;

export type TimelineRow =
  | {
      kind: 'entry';
      key: string;
      entry: CalEntry;
      start: string;
      end: string;
      /** Over, and nothing left to do about it (folded away with "earlier"). */
      past: boolean;
      /** Going on right now. */
      now: boolean;
      /** Other events or reserved time at the same time. */
      clashes: CalEntry[];
    }
  | { kind: 'trip'; key: string; trip: Trip; start: string; end: string; past: boolean; now: boolean }
  | { kind: 'free'; key: string; start: string; end: string; minutes: number; now: boolean; past: false };

export interface Timeline {
  /** All-day events and deadlines (above the timed rows). */
  allDay: CalEntry[];
  rows: TimelineRow[];
  /** How many rows are over (folded away until asked for). */
  earlier: number;
  /** Where the "now" line goes (an index into rows), or null when another row already shows the present. */
  nowIndex: number | null;
  /** Something still to come today. */
  ahead: boolean;
}

/** Things that take time: events and time reserved for a task. */
const takesTime = (e: CalEntry): boolean => e.kind === 'event' || e.kind === 'block';
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }): boolean => a.start < b.end && b.start < a.end;

/** A trip's times: the planned itinerary, else the window it has to fit in. */
function tripTimes(trip: Trip): { start: string; end: string } | null {
  if (trip.itinerary) return { start: trip.itinerary.start, end: trip.itinerary.end };
  const start = trip.notBefore ?? trip.arriveBy;
  const end = trip.arriveBy ?? trip.notBefore;
  return start && end ? { start, end } : null;
}

/**
 * The day in time order. `entries` may cover more days (only `date` is used);
 * `trips` are that day's commute trips. Free time is only worked out from
 * `nowLocal` on, and only when `free` is set (tomorrow's preview leaves it out).
 * `tz` is the home time zone (free minutes are real minutes, across DST changes).
 */
export function buildTimeline({
  entries,
  trips = [],
  date,
  nowLocal,
  free = true,
  tz = DEFAULT_TZ,
}: {
  entries: CalEntry[];
  trips?: Trip[];
  date: string;
  nowLocal: string;
  free?: boolean;
  tz?: string;
}): Timeline {
  const day = entries.filter((e) => coversDay(e, date) && !e.ghost);
  const allDay = day.filter((e) => e.allDay && e.kind !== 'due').sort(compareEntries);
  const timed = day.filter((e) => !e.allDay && takesTime(e)).sort(compareEntries);
  const busy = timed.filter((e) => takesTime(e) && !e.done);

  const rows: TimelineRow[] = [];
  for (const entry of timed) {
    // Reserved time for an open task stays in view until the task is done.
    const past = entry.kind === 'block' && !entry.done ? false : entry.end <= nowLocal;
    const clashes = entry.done ? [] : busy.filter((other) => other !== entry && overlaps(entry, other));
    rows.push({ kind: 'entry', key: entry.uid, entry, start: entry.start, end: entry.end, past, now: entry.start <= nowLocal && nowLocal < entry.end, clashes });
  }
  for (const trip of trips) {
    const times = trip.past ? null : tripTimes(trip);
    if (!times || times.start.slice(0, 10) > date) continue;
    rows.push({
      kind: 'trip',
      key: `trip|${trip.kind}|${times.start}`,
      trip,
      ...times,
      past: times.end <= nowLocal,
      now: times.start <= nowLocal && nowLocal < times.end,
    });
  }

  if (free) {
    const ahead = rows
      .filter((r) => r.kind === 'trip' || (r.kind === 'entry' && !r.entry.done))
      .filter((r) => r.end > nowLocal)
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    let cursor = nowLocal;
    for (const row of ahead) {
      if (row.start > cursor) {
        const minutes = minutesBetween(cursor, row.start, tz);
        if (minutes >= FREE_MINUTES) rows.push({ kind: 'free', key: `free|${cursor}`, start: cursor, end: row.start, minutes, now: cursor === nowLocal, past: false });
      }
      if (row.end > cursor) cursor = row.end;
    }
  }

  // Time order; at the same minute free time comes first, then trips (you leave before the event starts).
  const rank = { free: 0, trip: 1, entry: 2 } as const;
  rows.sort((a, b) => {
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    if (a.kind !== b.kind) return rank[a.kind] - rank[b.kind];
    return a.kind === 'entry' && b.kind === 'entry' ? compareEntries(a.entry, b.entry) : 0;
  });

  const earlier = rows.filter((r) => r.past).length;
  const presentShown = rows.some((r) => r.now);
  const firstAhead = rows.findIndex((r) => r.start > nowLocal);
  const nowIndex = !presentShown && firstAhead > 0 ? firstAhead : null;
  const ahead = rows.some((r) => r.kind !== 'free' && r.end > nowLocal);
  return { allDay, rows, earlier, nowIndex, ahead };
}

/** Tasks the timeline shows for the day: the ones with time reserved that day. */
export function timedTaskIds(entries: CalEntry[], date: string): Set<string> {
  const ids = new Set<string>();
  for (const e of entries) if (e.kind === 'block' && !e.ghost && coversDay(e, date)) ids.add(e.item.id);
  return ids;
}

/**
 * The top line's summary of what comes next: an event going on now, else the
 * first thing ahead (a trip to leave for, or an event) and the free time
 * before it. Null when nothing is left today.
 */
export function nextUp(
  tl: Timeline,
  nowLocal: string,
  tz: string = DEFAULT_TZ,
): { kind: 'now'; row: TimelineRow } | { kind: 'leave' | 'event'; row: TimelineRow; freeMinutes: number } | null {
  const current = tl.rows.find((r) => r.now && r.kind === 'entry' && r.entry.kind === 'event');
  if (current) return { kind: 'now', row: current };
  const next = tl.rows.find((r) => r.kind !== 'free' && r.start > nowLocal && !(r.kind === 'entry' && r.entry.done));
  if (!next) return null;
  return { kind: next.kind === 'trip' ? 'leave' : 'event', row: next, freeMinutes: minutesBetween(nowLocal, next.start, tz) };
}

/**
 * Today's one task list: overdue first, then due today, then the ones
 * scheduled for today. Tasks already on the timeline are left out, unless
 * they are overdue (those always stay where they cannot be missed).
 */
export function todayTasks(plan: Pick<DayPlan, 'overdue' | 'dueToday' | 'scheduledToday'>, onTimeline: Set<string> = new Set()): Item[] {
  const seen = new Set<string>();
  const out: Item[] = [];
  for (const task of plan.overdue) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    out.push(task);
  }
  for (const task of [...plan.dueToday, ...plan.scheduledToday]) {
    if (seen.has(task.id) || onTimeline.has(task.id)) continue;
    seen.add(task.id);
    out.push(task);
  }
  return out;
}

// ── Layout: what the page shows on this device ──────────────────────

export interface LayoutPart {
  key: string;
  /** Off until turned on in Customize. */
  defaultHidden?: boolean;
}

/** What is stored (per device): the section order, what is hidden, and every key known when it was saved. */
export interface LayoutPrefs {
  order: string[];
  hidden: string[];
  known: string[];
}

export interface Layout {
  /** Section keys in display order (hidden ones included, for Customize). */
  order: string[];
  visible: Set<string>;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** Stored JSON to prefs; anything unreadable counts as nothing stored. */
export function parseLayout(raw: string | null): LayoutPrefs | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== 'object') return null;
    return { order: strings(v.order), hidden: strings(v.hidden), known: strings(v.known) };
  } catch {
    return null;
  }
}

/**
 * The layout from what is stored. `sections` can be ordered; `others` (header
 * chips and options) can only be turned on and off. Keys added since the prefs
 * were saved get their default and sections new to them go last.
 */
export function resolveLayout(prefs: LayoutPrefs | null, sections: LayoutPart[], others: LayoutPart[] = []): Layout {
  const keys = new Set(sections.map((s) => s.key));
  const order = (prefs?.order ?? []).filter((k, i, all) => keys.has(k) && all.indexOf(k) === i);
  for (const s of sections) if (!order.includes(s.key)) order.push(s.key);
  const visible = new Set<string>();
  for (const part of [...sections, ...others]) {
    const known = prefs?.known.includes(part.key) ?? false;
    if (known ? !prefs!.hidden.includes(part.key) : !part.defaultHidden) visible.add(part.key);
  }
  return { order, visible };
}

/** What to store for a layout. */
export function layoutPrefs(layout: Layout, parts: LayoutPart[]): LayoutPrefs {
  const known = parts.map((p) => p.key);
  return { order: layout.order, hidden: known.filter((k) => !layout.visible.has(k)), known };
}

/** Moves a section one step up (-1) or down (+1); the order stays the same at either end. */
export function moveSection(order: string[], key: string, dir: -1 | 1): string[] {
  const i = order.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
