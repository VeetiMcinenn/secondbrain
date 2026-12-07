// The weekly review: what needs a decision (inbox, overdue and stale tasks,
// projects without a next step), what is coming up (the next two weeks) and
// what happened (tasks finished and journal entries written in the last
// seven days). Pure: the caller passes the items and the clock.
import { compareTasks, isOpen, isOverdue, isTask } from './tasks.ts';
import { addDays, diffDays, isDate, msToLocal } from './time.ts';
import type { Item } from './types.ts';

/** Open tasks without a due date that nobody touched for this many days are stale. */
export const STALE_DAYS = 14;
/** Waiting tasks deserve a follow-up sooner. */
export const WAITING_DAYS = 7;
/** How far ahead "Coming up" looks. */
export const HORIZON_DAYS = 14;
/** How far back "This week" looks (today included). */
export const LOOKBACK_DAYS = 7;

export interface ReviewInput {
  items: Iterable<Item>;
  today: string;
  tz: string;
  /** Current local date-time, for tasks due at a time today. */
  nowLocal?: string;
  /** Days without changes before an undated task counts as stale. */
  staleDays?: number;
}

export interface ComingUp {
  date: string;
  item: Item;
  /** A task or project due, or an event starting (one-off events only). */
  kind: 'due' | 'event';
}

export interface WeeklyReview {
  /** The looked-back range, inclusive. */
  from: string;
  to: string;
  inbox: Item[];
  overdue: Item[];
  stale: Item[];
  /** Active projects with no open task left: what is the next step? */
  stuckProjects: Item[];
  comingUp: ComingUp[];
  done: Item[];
  journal: Item[];
}

/** The local date an item was last changed or confirmed in a review. */
export function lastTouched(item: Item, tz: string): string {
  const updated = msToLocal(item.updatedAt, tz).slice(0, 10);
  const reviewed = item.props.reviewed;
  return isDate(reviewed) && reviewed > updated ? reviewed : updated;
}

function completedOn(item: Item, tz: string): string[] {
  const dates = item.completedAt && item.status === 'done' ? [msToLocal(item.completedAt, tz).slice(0, 10)] : [];
  const repeats = item.props.doneDates;
  if (Array.isArray(repeats)) dates.push(...repeats.filter(isDate));
  return dates;
}

export function weeklyReview({ items, today, tz, nowLocal, staleDays = STALE_DAYS }: ReviewInput): WeeklyReview {
  const all = [...items].filter((i) => !i.deletedAt);
  const byId = new Map(all.map((i) => [i.id, i]));
  const from = addDays(today, -(LOOKBACK_DAYS - 1));
  const horizon = addDays(today, HORIZON_DAYS);

  // Tasks under a paused or finished project (at any depth) are not asking for attention.
  const parked = (item: Item): boolean => {
    let parent = byId.get(item.parentId ?? '');
    for (let depth = 0; parent && depth < 20; depth++) {
      if (parent.status === 'paused' || (parent.type !== 'task' && !isOpen(parent))) return true;
      parent = byId.get(parent.parentId ?? '');
    }
    return false;
  };

  const review: WeeklyReview = { from, to: today, inbox: [], overdue: [], stale: [], stuckProjects: [], comingUp: [], done: [], journal: [] };
  const openTaskParents = new Set<string>();

  for (const item of all) {
    if (item.inbox) {
      review.inbox.push(item);
      continue;
    }
    if (item.type === 'journal') {
      if (item.start && item.start >= from && item.start <= today && item.body.trim()) review.journal.push(item);
      continue;
    }
    if (isTask(item)) {
      if (completedOn(item, tz).some((d) => d >= from && d <= today)) review.done.push(item);
      if (!isOpen(item)) continue;
      for (let p = item.parentId, depth = 0; p && depth < 20; p = byId.get(p)?.parentId ?? null, depth++) openTaskParents.add(p);
      if (isOverdue(item, today, nowLocal)) {
        review.overdue.push(item);
        continue;
      }
      if (parked(item)) continue;
      const due = item.due?.slice(0, 10) ?? null;
      if (due && due <= horizon) review.comingUp.push({ date: due, item, kind: 'due' });
      const idle = diffDays(lastTouched(item, tz), today);
      if (!due && (idle >= staleDays || (item.status === 'waiting' && idle >= Math.min(WAITING_DAYS, staleDays)))) review.stale.push(item);
      continue;
    }
    if (item.type === 'project' || item.type === 'course') {
      const due = item.due?.slice(0, 10) ?? null;
      if (isOpen(item) && item.status !== 'paused' && due && due >= today && due <= horizon) review.comingUp.push({ date: due, item, kind: 'due' });
      continue;
    }
    // One-off events only: routines (repeating events) are not news.
    if (item.type === 'event' && item.start && !item.rrule) {
      const date = item.start.slice(0, 10);
      if (date >= today && date <= horizon) review.comingUp.push({ date, item, kind: 'event' });
    }
  }

  review.stuckProjects = all
    .filter((p) => p.type === 'project' && p.status === 'active' && !openTaskParents.has(p.id))
    .sort((a, b) => a.title.localeCompare(b.title, 'fi'));
  review.inbox.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  review.overdue.sort(compareTasks);
  review.stale.sort((a, b) => (lastTouched(a, tz) < lastTouched(b, tz) ? -1 : 1));
  review.comingUp.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.item.start ?? a.item.due ?? '') < (b.item.start ?? b.item.due ?? '') ? -1 : 1));
  const lastDone = (i: Item): string => `${completedOn(i, tz).sort().at(-1) ?? ''} ${i.completedAt ?? ''}`;
  review.done.sort((a, b) => (lastDone(a) < lastDone(b) ? 1 : -1));
  review.journal.sort((a, b) => (a.start! < b.start! ? 1 : -1));
  return review;
}
