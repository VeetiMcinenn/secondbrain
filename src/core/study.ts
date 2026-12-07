// University life: study periods, the courses in them, and each course's
// assignments (tasks), exams (events of kind "exam") and timetable
// (repeating events). Pure: the caller passes the items and today's date.
import { compareTasks, isOpen, isTask } from './tasks.ts';
import { addDays, diffDays, isoWeek, startOfWeek } from './time.ts';
import type { Item } from './types.ts';

/** What a course event is; stored as props.kind. */
export const COURSE_EVENT_KINDS = ['lecture', 'exercise', 'exam', 'other'] as const;
export type CourseEventKind = (typeof COURSE_EVENT_KINDS)[number];

export function eventKind(item: Item): CourseEventKind | null {
  const kind = item.props.kind;
  return typeof kind === 'string' && (COURSE_EVENT_KINDS as readonly string[]).includes(kind) ? (kind as CourseEventKind) : null;
}

export const isExam = (item: Item): boolean => item.type === 'event' && !item.deletedAt && item.props.kind === 'exam';

/** Credits as a number (props.credits may be a number or a string like "5" or "2,5"). */
export function credits(course: Item): number {
  const value = course.props.credits;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The period containing `today`; otherwise the next one to start; otherwise the latest. */
export function currentPeriod(periods: Item[], today: string): Item | null {
  const dated = periods.filter((p) => p.type === 'period' && !p.deletedAt && p.start).sort((a, b) => (a.start! < b.start! ? -1 : 1));
  return (
    dated.find((p) => p.start! <= today && today <= (p.end ?? p.start!)) ??
    dated.find((p) => p.start! > today) ??
    dated.at(-1) ??
    null
  );
}

export interface PeriodProgress {
  state: 'before' | 'during' | 'after';
  /** 1-based week of the period (by Monday-starting weeks), and how many weeks it has. */
  week: number;
  weeks: number;
  /** Days until the end (during) or until the start (before). */
  daysLeft: number;
  /** 0…1 of the period's days that have passed. */
  fraction: number;
}

export function periodProgress(period: Item, today: string): PeriodProgress {
  const start = period.start!.slice(0, 10);
  const end = (period.end ?? period.start!).slice(0, 10);
  const days = diffDays(start, end) + 1;
  const weeks = Math.floor(diffDays(startOfWeek(start), startOfWeek(end)) / 7) + 1;
  if (today < start) return { state: 'before', week: 0, weeks, daysLeft: diffDays(today, start), fraction: 0 };
  if (today > end) return { state: 'after', week: weeks, weeks, daysLeft: 0, fraction: 1 };
  return {
    state: 'during',
    week: Math.floor(diffDays(startOfWeek(start), startOfWeek(today)) / 7) + 1,
    weeks,
    daysLeft: diffDays(today, end),
    fraction: (diffDays(start, today) + 1) / days,
  };
}

export interface CourseSummary {
  course: Item;
  credits: number;
  /** Open tasks (assignments, exercises…), earliest due first. */
  open: Item[];
  overdue: Item[];
  done: number;
  total: number;
  /** The next open task with a due date today or later. */
  next: Item | null;
  /** Exams from today on, earliest first. */
  exams: Item[];
  /** Repeating events: the course's timetable. */
  timetable: Item[];
}

/** Children, grandchildren… of an item, from a parent → children index. */
function descendantsOf(id: string, children: Map<string, Item[]>): Item[] {
  const out: Item[] = [];
  const stack = [...(children.get(id) ?? [])];
  const seen = new Set([id]);
  while (stack.length) {
    const item = stack.pop()!;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    stack.push(...(children.get(item.id) ?? []));
  }
  return out;
}

export function childrenIndex(items: Iterable<Item>): Map<string, Item[]> {
  const map = new Map<string, Item[]>();
  for (const item of items) {
    if (item.deletedAt || !item.parentId) continue;
    const list = map.get(item.parentId);
    if (list) list.push(item);
    else map.set(item.parentId, [item]);
  }
  return map;
}

export function courseSummary(course: Item, children: Map<string, Item[]>, today: string): CourseSummary {
  const all = descendantsOf(course.id, children);
  const tasks = all.filter((i) => isTask(i) && i.status !== 'cancelled');
  const open = tasks.filter(isOpen).sort(compareTasks);
  const overdue = open.filter((t) => t.due && t.due.slice(0, 10) < today);
  return {
    course,
    credits: credits(course),
    open,
    overdue,
    done: tasks.length - open.length,
    total: tasks.length,
    next: open.find((t) => t.due && t.due.slice(0, 10) >= today) ?? null,
    exams: all
      .filter((i) => isExam(i) && i.start && i.start.slice(0, 10) >= today)
      .sort((a, b) => (a.start! < b.start! ? -1 : 1)),
    timetable: all
      .filter((i) => i.type === 'event' && i.rrule && !i.deletedAt)
      .sort((a, b) => ((a.start ?? '').slice(11) < (b.start ?? '').slice(11) ? -1 : 1)),
  };
}

export interface TimelineEntry {
  date: string;
  item: Item;
  course: Item;
  kind: 'deadline' | 'exam';
}

export interface TimelineWeek {
  /** ISO week number and the Monday it starts on. */
  week: number;
  monday: string;
  entries: TimelineEntry[];
}

export interface PeriodOverview {
  period: Item;
  progress: PeriodProgress;
  courses: CourseSummary[];
  credits: { total: number; done: number };
  /** Open deadlines and exams of the period's courses, by week (from today, or from the start for past periods). */
  timeline: TimelineWeek[];
}

const STATUS_ORDER: Record<string, number> = { active: 0, planned: 1, done: 2 };

export function periodOverview(period: Item, items: Iterable<Item>, today: string): PeriodOverview {
  const children = childrenIndex(items);
  const courses = (children.get(period.id) ?? [])
    .filter((c) => c.type === 'course')
    .sort((a, b) => (STATUS_ORDER[a.status ?? 'active'] ?? 0) - (STATUS_ORDER[b.status ?? 'active'] ?? 0) || a.title.localeCompare(b.title, 'fi'))
    .map((course) => courseSummary(course, children, today));
  const progress = periodProgress(period, today);
  const from = progress.state === 'after' ? period.start!.slice(0, 10) : today;

  const entries: TimelineEntry[] = [];
  for (const summary of courses) {
    for (const task of summary.open) {
      const date = task.due?.slice(0, 10);
      if (date && date >= from) entries.push({ date, item: task, course: summary.course, kind: 'deadline' });
    }
    for (const exam of descendantsOf(summary.course.id, children).filter(isExam)) {
      const date = exam.start!.slice(0, 10);
      if (date >= from) entries.push({ date, item: exam, course: summary.course, kind: 'exam' });
    }
  }
  entries.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.item.start ?? a.item.due ?? '') < (b.item.start ?? b.item.due ?? '') ? -1 : 1));
  const timeline: TimelineWeek[] = [];
  for (const entry of entries) {
    const monday = startOfWeek(entry.date);
    let week = timeline.at(-1);
    if (!week || week.monday !== monday) {
      week = { week: isoWeek(entry.date).week, monday, entries: [] };
      timeline.push(week);
    }
    week.entries.push(entry);
  }

  return {
    period,
    progress,
    courses,
    credits: {
      total: courses.reduce((sum, c) => sum + c.credits, 0),
      done: courses.filter((c) => c.course.status === 'done').reduce((sum, c) => sum + c.credits, 0),
    },
    timeline,
  };
}

/** Exams in the next `days` days (for the Today page), with their course. */
export function upcomingExams(items: Iterable<Item>, today: string, days = 14): { exam: Item; course: Item | null; inDays: number }[] {
  const all = [...items];
  const byId = new Map(all.map((i) => [i.id, i]));
  const until = addDays(today, days);
  return all
    .filter((i) => isExam(i) && i.start && i.start.slice(0, 10) >= today && i.start.slice(0, 10) <= until)
    .sort((a, b) => (a.start! < b.start! ? -1 : 1))
    .map((exam) => {
      let course = byId.get(exam.parentId ?? '') ?? null;
      while (course && course.type !== 'course') course = byId.get(course.parentId ?? '') ?? null;
      return { exam, course, inDays: diffDays(today, exam.start!.slice(0, 10)) };
    });
}
