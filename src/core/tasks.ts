// Task logic shared by the server and the web app: sorting, the daily plan
// (overdue / due today / scheduled today / upcoming), progress of projects.
import { addDays } from './time.ts';
import { CLOSED_STATUSES, type Item } from './types.ts';

export function isOpen(item: Item): boolean {
  return !item.deletedAt && !CLOSED_STATUSES.has(item.status ?? '');
}

export function isTask(item: Item): boolean {
  return item.type === 'task' && !item.deletedAt;
}

/** Due date part ('YYYY-MM-DD') or null. */
export function dueDate(item: Item): string | null {
  return item.due ? item.due.slice(0, 10) : null;
}

/** Overdue: an open task whose due date (or due time, for date-times) has passed. */
export function isOverdue(item: Item, today: string, nowLocal?: string): boolean {
  if (!isTask(item) || !isOpen(item) || !item.due) return false;
  if (item.due.length > 10 && nowLocal) return item.due < nowLocal;
  return item.due.slice(0, 10) < today;
}

/** Sort: earliest due first (no date last), then higher priority, then oldest. */
export function compareTasks(a: Item, b: Item): number {
  if (a.due !== b.due) {
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due < b.due ? -1 : 1;
  }
  if (a.priority !== b.priority) return b.priority - a.priority;
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

export interface DayPlan {
  overdue: Item[];
  dueToday: Item[];
  /** Tasks with a time block (start) today that are not due today. */
  scheduledToday: Item[];
  /** Due in the next `days` days (after today). */
  upcoming: Item[];
  /** Finished today. */
  doneToday: Item[];
}

export function planForDay(items: Iterable<Item>, today: string, days = 7, isTodayCompletion?: (iso: string) => boolean): DayPlan {
  const plan: DayPlan = { overdue: [], dueToday: [], scheduledToday: [], upcoming: [], doneToday: [] };
  const horizon = addDays(today, days);
  for (const item of items) {
    if (!isTask(item)) continue;
    if (!isOpen(item)) {
      if (item.completedAt && isTodayCompletion?.(item.completedAt)) plan.doneToday.push(item);
      continue;
    }
    // A recurring task stays open when ticked off; it remembers the days it was done.
    const doneDates = item.props.doneDates;
    if (Array.isArray(doneDates) && doneDates.includes(today)) plan.doneToday.push(item);
    const due = dueDate(item);
    const start = item.start?.slice(0, 10) ?? null;
    if (due && due < today) plan.overdue.push(item);
    else if (due === today) plan.dueToday.push(item);
    else if (start === today) plan.scheduledToday.push(item);
    else if (due && due <= horizon) plan.upcoming.push(item);
  }
  plan.overdue.sort(compareTasks);
  plan.dueToday.sort(compareTasks);
  plan.scheduledToday.sort((a, b) => ((a.start ?? '') < (b.start ?? '') ? -1 : 1));
  plan.upcoming.sort(compareTasks);
  return plan;
}

/** A task that belongs to another task (shown under it, not on its own in task lists). */
export function isSubtask(item: Item, get: (id: string | null) => Item | undefined): boolean {
  if (item.type !== 'task' || !item.parentId) return false;
  const parent = get(item.parentId);
  return !!parent && parent.type === 'task' && !parent.deletedAt;
}

/** All descendants of an item (children, grandchildren, ...). */
export function descendants(id: string, childrenOf: (id: string) => Item[]): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>([id]);
  const stack = [...childrenOf(id)];
  while (stack.length) {
    const item = stack.pop()!;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    stack.push(...childrenOf(item.id));
  }
  return out;
}

/** Finished vs all tasks among the given items (cancelled tasks do not count). */
export function progress(items: Item[]): { done: number; total: number } {
  const tasks = items.filter((i) => isTask(i) && i.status !== 'cancelled');
  return { done: tasks.filter((t) => t.status === 'done').length, total: tasks.length };
}

/** "P1" (high) … "P3" (low), or '' for no priority. */
export function priorityLabel(priority: number): string {
  return priority > 0 ? `P${4 - priority}` : '';
}
