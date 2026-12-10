// Recurring events and tasks: a practical subset of RFC 5545 recurrence rules.
//
// Supported: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, COUNT, UNTIL,
// BYDAY (with ordinals such as 2TU or -1FR for monthly and yearly rules),
// BYMONTHDAY, BYMONTH and BYSETPOS. WKST is accepted, but weeks always start
// on Monday. Anything else (BYHOUR, BYWEEKNO, ...) is rejected instead of
// being silently misread.
//
// Expansion works on local calendar dates in the home time zone, so a lecture
// at 10:15 stays at 10:15 after a daylight saving change. A start time that
// falls into the spring gap moves forward (03:30 → 04:30) as RFC 5545 says.
// End times are wall-clock too: an event from 22:00 to 06:00 ends at 06:00 on
// every night, even the one that is an hour shorter or longer.
import {
  addDays,
  daysInMonth,
  DEFAULT_TZ,
  diffDays,
  isDate,
  isDateTime,
  localToMs,
  msToLocal,
  normalizeLocal,
  startOfWeek,
  weekday,
} from './time.ts';
import { CLOSED_STATUSES, type Item, type ItemPatch } from './types.ts';

export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface WeekdayNum {
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  day: number;
  /** 0 = every such weekday in the period; 1 = first, 2 = second, -1 = last … */
  n: number;
}

export interface RRule {
  freq: Freq;
  interval: number;
  count: number | null;
  /** Inclusive end, as a local date or date-time. */
  until: string | null;
  byDay: WeekdayNum[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
}

export const DAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;

export class RRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RRuleError';
  }
}

// ── Parsing and formatting ───────────────────────────────────────────

function numbers(value: string, name: string, min: number, max: number, signed = false): number[] {
  return value.split(',').map((s) => {
    if (!/^[+-]?\d+$/.test(s)) throw new RRuleError(`${name}: "${s}" is not a number`);
    const n = Number(s);
    const size = signed ? Math.abs(n) : n;
    if (size < min || size > max || (!signed && s.startsWith('-'))) throw new RRuleError(`${name}: ${s} is out of range`);
    return n;
  });
}

function single(value: string, name: string, min: number, max: number): number {
  if (value.includes(',')) throw new RRuleError(`${name} takes a single number`);
  return numbers(value, name, min, max)[0];
}

function parseWeekdayNum(text: string): WeekdayNum {
  const m = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(text);
  if (!m) throw new RRuleError(`BYDAY: "${text}" is not a weekday`);
  const n = m[1] ? Number(m[1]) : 0;
  if (m[1] && (n === 0 || Math.abs(n) > 53)) throw new RRuleError(`BYDAY: ${text} is out of range`);
  return { day: DAY_CODES.indexOf(m[2] as (typeof DAY_CODES)[number]) + 1, n };
}

function parseUntil(value: string, tz: string): string {
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (m && isDate(`${m[1]}-${m[2]}-${m[3]}`)) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (m && isDateTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`)) {
    if (!m[7]) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
    return msToLocal(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), tz);
  }
  if (isDate(value) || isDateTime(value)) return value;
  throw new RRuleError(`UNTIL: "${value}" is not a date`);
}

/** Parse an RRULE value (with or without the "RRULE:" prefix). Throws RRuleError. */
export function parseRRule(value: string, tz: string = DEFAULT_TZ): RRule {
  const rule: RRule = { freq: 'DAILY', interval: 1, count: null, until: null, byDay: [], byMonthDay: [], byMonth: [], bySetPos: [] };
  const text = value.trim().replace(/^RRULE:/i, '').toUpperCase();
  let freq: string | null = null;
  for (const part of text.split(';')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq <= 0) throw new RRuleError(`"${part}" is not NAME=VALUE`);
    const name = part.slice(0, eq);
    const v = part.slice(eq + 1);
    switch (name) {
      case 'FREQ':
        if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(v)) {
          throw new RRuleError(`FREQ=${v} is not supported (use DAILY, WEEKLY, MONTHLY or YEARLY)`);
        }
        freq = v;
        break;
      case 'INTERVAL':
        rule.interval = single(v, name, 1, 1000);
        break;
      case 'COUNT':
        rule.count = single(v, name, 1, 10000);
        break;
      case 'UNTIL':
        rule.until = parseUntil(v, tz);
        break;
      case 'BYDAY':
        rule.byDay = v.split(',').map(parseWeekdayNum);
        break;
      case 'BYMONTHDAY':
        rule.byMonthDay = numbers(v, name, 1, 31, true);
        break;
      case 'BYMONTH':
        rule.byMonth = numbers(v, name, 1, 12);
        break;
      case 'BYSETPOS':
        rule.bySetPos = numbers(v, name, 1, 366, true);
        break;
      case 'WKST':
        if (!(DAY_CODES as readonly string[]).includes(v)) throw new RRuleError(`WKST: "${v}" is not a weekday`);
        break;
      default:
        throw new RRuleError(`${name} is not supported`);
    }
  }
  if (!freq) throw new RRuleError('FREQ is missing');
  rule.freq = freq as Freq;
  if (rule.count !== null && rule.until !== null) throw new RRuleError('use COUNT or UNTIL, not both');
  if (rule.byDay.some((d) => d.n !== 0) && rule.freq !== 'MONTHLY' && rule.freq !== 'YEARLY') {
    throw new RRuleError('numbered weekdays (like 2TU) need FREQ=MONTHLY or FREQ=YEARLY');
  }
  return rule;
}

function formatUntil(until: string, tz: string): string {
  if (until.length <= 10) return until.replaceAll('-', '');
  return new Date(localToMs(until, tz)).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
}

export function formatRRule(rule: RRule, tz: string = DEFAULT_TZ): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byMonth.length) parts.push(`BYMONTH=${rule.byMonth.join(',')}`);
  if (rule.byMonthDay.length) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(',')}`);
  if (rule.byDay.length) parts.push(`BYDAY=${rule.byDay.map((d) => (d.n ? String(d.n) : '') + DAY_CODES[d.day - 1]).join(',')}`);
  if (rule.bySetPos.length) parts.push(`BYSETPOS=${rule.bySetPos.join(',')}`);
  if (rule.count !== null) parts.push(`COUNT=${rule.count}`);
  if (rule.until) parts.push(`UNTIL=${formatUntil(rule.until, tz)}`);
  return parts.join(';');
}

// ── Expansion ────────────────────────────────────────────────────────

/** What a recurring item looks like to the engine. */
export interface Series {
  /** The first occurrence: a local date (all-day) or date-time. */
  start: string;
  /** End of the first occurrence (the last day, for all-day items), or null. */
  end: string | null;
  rrule: string | null;
  exdates?: readonly string[];
}

export interface Occurrence {
  /** Local start (a time in the spring DST gap is moved forward). */
  start: string;
  end: string | null;
  /** The occurrence as the rule generates it (its RECURRENCE-ID); exdates refer to this. */
  key: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const dateOf = (y: number, m: number, d: number): string => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
const ymd = (date: string): [number, number, number] => date.split('-').map(Number) as [number, number, number];

function makeOccurrence(series: Series, tz: string): (date: string) => Occurrence {
  const startDate = series.start.slice(0, 10);
  const time = series.start.length > 10 ? series.start.slice(11, 16) : null;
  const end = series.end;
  const endDays = end ? diffDays(startDate, end.slice(0, 10)) : 0;
  const endTime = end && time && end.length > 10 ? end.slice(11, 16) : null;
  return (date) => {
    const key = time ? `${date}T${time}` : date;
    const start = time ? normalizeLocal(key, tz) : key;
    if (!end) return { key, start, end: null };
    const endDate = addDays(date, Math.max(0, endDays));
    let endValue = endTime ? normalizeLocal(`${endDate}T${endTime}`, tz) : endDate;
    if (endTime && endValue < start) endValue = start;
    return { key, start, end: endValue };
  };
}

/** Days of month `m` the rule selects (BYMONTHDAY, else BYDAY, else the start's day). */
function daysOfMonth(rule: RRule, y: number, m: number, startDay: number): string[] {
  const dim = daysInMonth(y, m);
  let days: number[];
  if (rule.byMonthDay.length) {
    days = rule.byMonthDay.map((md) => (md > 0 ? md : dim + md + 1)).filter((d) => d >= 1 && d <= dim);
    if (rule.byDay.length) days = days.filter((d) => rule.byDay.some((b) => b.day === weekday(dateOf(y, m, d))));
  } else if (rule.byDay.length) {
    days = [];
    const first = weekday(dateOf(y, m, 1));
    for (const b of rule.byDay) {
      const all: number[] = [];
      for (let d = 1 + ((b.day - first + 7) % 7); d <= dim; d += 7) all.push(d);
      if (b.n === 0) days.push(...all);
      else {
        const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n];
        if (pick !== undefined) days.push(pick);
      }
    }
  } else {
    days = startDay <= dim ? [startDay] : [];
  }
  return [...new Set(days)].sort((a, b) => a - b).map((d) => dateOf(y, m, d));
}

/** BYDAY relative to a whole year (FREQ=YEARLY without BYMONTH or BYMONTHDAY). */
function weekdaysOfYear(byDay: WeekdayNum[], y: number): string[] {
  const out: string[] = [];
  const jan1 = dateOf(y, 1, 1);
  const length = diffDays(jan1, dateOf(y + 1, 1, 1));
  for (const b of byDay) {
    const all: string[] = [];
    for (let i = (b.day - weekday(jan1) + 7) % 7; i < length; i += 7) all.push(addDays(jan1, i));
    if (b.n === 0) out.push(...all);
    else {
      const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n];
      if (pick) out.push(pick);
    }
  }
  return [...new Set(out)].sort();
}

/** Candidate dates of the k-th period after the start's period, in order. */
function datesInPeriod(rule: RRule, start: string, k: number): string[] {
  const [sy, sm, sd] = ymd(start);
  let dates: string[];
  switch (rule.freq) {
    case 'DAILY': {
      const date = addDays(start, k * rule.interval);
      const [, m, d] = ymd(date);
      const dim = daysInMonth(ymd(date)[0], m);
      const ok =
        (!rule.byMonth.length || rule.byMonth.includes(m)) &&
        (!rule.byMonthDay.length || rule.byMonthDay.some((md) => (md > 0 ? md : dim + md + 1) === d)) &&
        (!rule.byDay.length || rule.byDay.some((b) => b.day === weekday(date)));
      dates = ok ? [date] : [];
      break;
    }
    case 'WEEKLY': {
      const monday = addDays(startOfWeek(start), 7 * k * rule.interval);
      const days = rule.byDay.length ? rule.byDay.map((b) => b.day) : [weekday(start)];
      dates = [...new Set(days)].sort((a, b) => a - b).map((d) => addDays(monday, d - 1));
      if (rule.byMonth.length) dates = dates.filter((d) => rule.byMonth.includes(ymd(d)[1]));
      break;
    }
    case 'MONTHLY': {
      const total = sy * 12 + (sm - 1) + k * rule.interval;
      const y = Math.floor(total / 12);
      const m = (total % 12) + 1;
      dates = !rule.byMonth.length || rule.byMonth.includes(m) ? daysOfMonth(rule, y, m, sd) : [];
      break;
    }
    case 'YEARLY': {
      const y = sy + k * rule.interval;
      if (rule.byDay.length && !rule.byMonth.length && !rule.byMonthDay.length) dates = weekdaysOfYear(rule.byDay, y);
      else {
        // RFC 5545: without BYMONTH, BYMONTHDAY picks its days in every month of the year.
        const months = rule.byMonth.length
          ? [...new Set(rule.byMonth)].sort((a, b) => a - b)
          : rule.byMonthDay.length
            ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
            : [sm];
        dates = months.flatMap((m) => daysOfMonth(rule, y, m, sd));
      }
      break;
    }
  }
  if (rule.bySetPos.length && dates.length) {
    const picked = rule.bySetPos.map((p) => (p > 0 ? dates[p - 1] : dates[dates.length + p])).filter((d): d is string => !!d);
    dates = [...new Set(picked)].sort();
  }
  return dates;
}

/** Index of the period that contains `date` (may be negative). */
function periodIndex(rule: RRule, start: string, date: string): number {
  const [sy, sm] = ymd(start);
  const [y, m] = ymd(date);
  switch (rule.freq) {
    case 'DAILY':
      return Math.floor(diffDays(start, date) / rule.interval);
    case 'WEEKLY':
      return Math.floor(diffDays(startOfWeek(start), startOfWeek(date)) / 7 / rule.interval);
    case 'MONTHLY':
      return Math.floor(((y - sy) * 12 + (m - sm)) / rule.interval);
    case 'YEARLY':
      return Math.floor((y - sy) / rule.interval);
  }
}

const MAX_EMPTY_PERIODS = 2000; // e.g. BYMONTH=2;BYMONTHDAY=30 never matches
const MAX_PERIODS = 200_000;

/**
 * Running occurrence counts of COUNT rules, so a query far into a series can
 * skip ahead without generating every earlier occurrence again.
 * `before[k]` = occurrences produced before period k (the start counts as one).
 */
interface CountRun {
  before: number[];
  /** Consecutive empty periods at the end of `before`. */
  empty: number;
  /** The series has ended (COUNT reached or the rule stopped matching). */
  ended: boolean;
}
const countRuns = new Map<string, CountRun>();
const MAX_COUNT_RUNS = 500;

/** Occurrences produced before period `k` of a COUNT rule, or null when the series ends before it. */
function producedBefore(rule: RRule, text: string, start: string, k: number): number | null {
  const count = rule.count ?? Infinity;
  const plain = !rule.byDay.length && !rule.byMonthDay.length && !rule.byMonth.length && !rule.bySetPos.length;
  // Plain daily and weekly rules have exactly one occurrence per period: the start, then one each.
  if (plain && (rule.freq === 'DAILY' || rule.freq === 'WEEKLY')) return Math.max(1, k) < count ? Math.max(1, k) : null;
  const id = `${start}|${text}`;
  let run = countRuns.get(id);
  if (!run) {
    if (countRuns.size >= MAX_COUNT_RUNS) countRuns.clear();
    run = { before: [1], empty: 0, ended: false };
    countRuns.set(id, run);
  }
  while (run.before.length <= k && !run.ended) {
    const j = run.before.length - 1;
    const n = datesInPeriod(rule, start, j).filter((date) => date > start).length;
    const total = run.before[j] + n;
    run.empty = n === 0 ? run.empty + 1 : 0;
    if (total >= count || run.empty > MAX_EMPTY_PERIODS || run.before.length >= MAX_PERIODS) run.ended = true;
    else run.before.push(total);
  }
  return k < run.before.length ? run.before[k] : null;
}

/**
 * Occurrences in chronological order. With `fromDate`, the expansion skips
 * ahead to about that date (earlier occurrences may be left out); COUNT rules
 * count the skipped periods (cached per rule).
 * The first occurrence is always the series start, as in RFC 5545; exdates
 * are left out but still count towards COUNT.
 */
export function* occurrences(series: Series, fromDate?: string, tz: string = DEFAULT_TZ): Generator<Occurrence> {
  const make = makeOccurrence(series, tz);
  const start = series.start.slice(0, 10);
  const excluded = new Set(series.exdates ?? []);
  const isExcluded = (occ: Occurrence): boolean => excluded.has(occ.key) || excluded.has(occ.key.slice(0, 10));
  if (!series.rrule) {
    const only = make(start);
    if (!isExcluded(only)) yield only;
    return;
  }
  const rule = parseRRule(series.rrule, tz);
  const until = rule.until;
  const afterUntil = (key: string): boolean =>
    until !== null && (until.length <= 10 || key.length <= 10 ? key.slice(0, 10) > until.slice(0, 10) : key > until);

  let k = fromDate ? Math.max(0, periodIndex(rule, start, fromDate) - 1) : 0;
  let produced = 0;
  if (k > 0 && rule.count !== null) {
    const before = producedBefore(rule, series.rrule, start, k);
    if (before === null) return;
    produced = before;
  }
  if (k === 0) {
    const first = make(start);
    if (afterUntil(first.key)) return;
    produced = 1;
    if (!isExcluded(first)) yield first;
    if (rule.count !== null && produced >= rule.count) return;
  }
  let empty = 0;
  for (let guard = 0; guard < MAX_PERIODS; guard++, k++) {
    const dates = datesInPeriod(rule, start, k);
    if (dates.length === 0) {
      if (++empty > MAX_EMPTY_PERIODS) return;
      continue;
    }
    empty = 0;
    for (const date of dates) {
      if (date <= start) continue;
      const occ = make(date);
      if (afterUntil(occ.key)) return;
      produced++;
      if (!isExcluded(occ)) yield occ;
      if (rule.count !== null && produced >= rule.count) return;
    }
  }
}

/** The last calendar day an occurrence covers (an end at exactly 00:00 belongs to the day before). */
export function lastDay(occ: { start: string; end: string | null }): string {
  const startDate = occ.start.slice(0, 10);
  if (!occ.end) return startDate;
  let endDate = occ.end.slice(0, 10);
  if (occ.end.length > 10 && occ.end.endsWith('T00:00') && occ.end > occ.start) endDate = addDays(endDate, -1);
  return endDate < startDate ? startDate : endDate;
}

/** Occurrences that overlap the local dates `from`…`to` (inclusive). */
export function occurrencesBetween(series: Series, from: string, to: string, tz: string = DEFAULT_TZ, limit = 2000): Occurrence[] {
  const span = series.end ? Math.max(0, diffDays(series.start.slice(0, 10), series.end.slice(0, 10))) : 0;
  const out: Occurrence[] = [];
  for (const occ of occurrences(series, addDays(from, -span - 1), tz)) {
    if (occ.start.slice(0, 10) > to) break;
    if (lastDay(occ) >= from) out.push(occ);
    if (out.length >= limit) break;
  }
  return out;
}

/** The first occurrence on a date after `afterDate`, or null when the series has ended. */
export function nextOccurrenceAfter(series: Series, afterDate: string, tz: string = DEFAULT_TZ): Occurrence | null {
  for (const occ of occurrences(series, afterDate, tz)) if (occ.key.slice(0, 10) > afterDate) return occ;
  return null;
}

// ── Editing recurring items ──────────────────────────────────────────

const shiftLocal = (value: string, days: number): string => addDays(value.slice(0, 10), days) + value.slice(10);

/**
 * The rule for a whole series moved by `days`, so that its new first
 * occurrence is `newStart`. Plain weekdays shift along; a month day or a
 * numbered weekday (2TU, -1FR) is worked out again from the new date, so
 * "monthly on the 28th" dragged to the 2nd becomes "monthly on the 2nd".
 * Throws RRuleError when the moved pattern cannot be written as a rule
 * (several month days or numbered weekdays crossing a month boundary).
 */
export function shiftRRule(rrule: string, days: number, newStart: string, tz: string = DEFAULT_TZ): string {
  if (!days) return rrule;
  const rule = parseRRule(rrule, tz);
  const date = newStart.slice(0, 10);
  const [y, m, d] = ymd(date);
  const [, oldMonth] = ymd(addDays(date, -days));
  const dim = daysInMonth(y, m);
  const shiftDay = ((days % 7) + 7) % 7;
  const refuse = (): never => {
    throw new RRuleError('this repeat pattern cannot be moved by dragging; edit the rule instead');
  };

  if (rule.bySetPos.length) refuse();
  let byDay = rule.byDay;
  if (byDay.some((b) => b.n !== 0)) {
    if (byDay.length !== 1 || rule.byMonthDay.length || (rule.freq === 'YEARLY' && rule.byMonth.length !== 1)) refuse();
    // Near the month's end, count from the end when the rule did (-1FR = last Friday); a 5th weekday becomes "last".
    const fromEnd = -Math.ceil((dim - d + 1) / 7);
    const fromStart = Math.ceil(d / 7);
    byDay = [{ day: weekday(date), n: (byDay[0].n < 0 && fromEnd >= -2) || fromStart === 5 ? fromEnd : fromStart }];
  } else {
    byDay = byDay.map((b) => ({ ...b, day: ((b.day - 1 + shiftDay) % 7) + 1 }));
  }

  let byMonthDay = rule.byMonthDay;
  if (byMonthDay.length === 1) {
    const fromEnd = d - dim - 1;
    byMonthDay = [byMonthDay[0] < 0 && fromEnd >= -7 ? fromEnd : d];
  } else if (byMonthDay.length > 1) {
    byMonthDay = byMonthDay.map((md) => md + days);
    if (byMonthDay.some((md, i) => Math.sign(md) !== Math.sign(rule.byMonthDay[i]) || Math.abs(md) > 28)) refuse();
  }

  let byMonth = rule.byMonth;
  if (rule.freq === 'YEARLY' && m !== oldMonth && byMonth.length) {
    if (byMonth.length > 1) refuse();
    byMonth = [m];
  }
  return formatRRule({ ...rule, byDay, byMonthDay, byMonth, until: rule.until ? shiftLocal(rule.until, days) : null }, tz);
}

/**
 * Make the day a rule repeats on explicit (WEEKLY → BYDAY, MONTHLY →
 * BYMONTHDAY, YEARLY → BYMONTH + BYMONTHDAY). Then moving one occurrence of
 * a recurring task (its start) doesn't move the whole pattern.
 */
export function pinRRule(rrule: string, start: string, tz: string = DEFAULT_TZ): string {
  const rule = parseRRule(rrule, tz);
  const [, m, d] = ymd(start.slice(0, 10));
  if (rule.freq === 'WEEKLY' && !rule.byDay.length) rule.byDay = [{ day: weekday(start.slice(0, 10)), n: 0 }];
  else if (rule.freq === 'MONTHLY' && !rule.byDay.length && !rule.byMonthDay.length) rule.byMonthDay = [d];
  else if (rule.freq === 'YEARLY' && !rule.byDay.length && !rule.byMonth.length) {
    rule.byMonth = [m];
    if (!rule.byMonthDay.length) rule.byMonthDay = [d];
  } else return rrule;
  return formatRRule(rule, tz);
}

/**
 * Completing a recurring task moves it to its next occurrence instead of
 * closing it. The next date is the first occurrence after both the current
 * due date and today, so a weekly task finished late lands on its next
 * regular day, not in the past. A time block moves along with it, and COUNT
 * counts down. Returns null when the series has ended (the task is then
 * simply done).
 */
export function advanceRecurringTask(
  task: Pick<Item, 'due' | 'start' | 'end' | 'rrule' | 'exdates'>,
  today: string,
  tz: string = DEFAULT_TZ,
): ItemPatch | null {
  const anchor = task.due ?? task.start;
  if (!task.rrule || !anchor) return null;
  const rule = parseRRule(task.rrule, tz);
  const anchorDate = anchor.slice(0, 10);
  const after = anchorDate > today ? anchorDate : today;
  const series: Series = { start: anchor, end: null, rrule: task.rrule, exdates: task.exdates };
  const next = nextOccurrenceAfter(series, after, tz);
  if (!next) return null;

  const delta = diffDays(anchorDate, next.key.slice(0, 10));
  const shift = (value: string | null): string | null => (value ? shiftLocal(value, delta) : value);
  const patch: ItemPatch = task.due
    ? { due: next.key, ...(task.start ? { start: shift(task.start), end: shift(task.end) } : {}) }
    : { start: next.key, end: shift(task.end) };
  if (rule.count !== null) {
    let position = 0;
    for (const occ of occurrences({ ...series, exdates: [] }, undefined, tz)) {
      if (occ.key === next.key) break;
      position++;
    }
    patch.rrule = formatRRule({ ...rule, count: rule.count - position }, tz);
  }
  patch.exdates = task.exdates.filter((x) => x.slice(0, 10) > next.key.slice(0, 10));
  return patch;
}

// ── Reminders ────────────────────────────────────────────────────────

/** Reminders for all-day items are relative to this time on the day. */
export const ALL_DAY_REMINDER_TIME = '09:00';

export interface DueReminder {
  itemId: string;
  /** Occurrence key (the start the reminder belongs to). */
  key: string;
  /** Minutes before the start. */
  offset: number;
  /** When to remind, epoch ms. */
  at: number;
  /** Local start of the occurrence. */
  start: string;
}

/** Epoch ms of an occurrence start; all-day starts count as 09:00 local. */
export function reminderBase(start: string, tz: string = DEFAULT_TZ): number {
  return localToMs(start.length > 10 ? start : `${start}T${ALL_DAY_REMINDER_TIME}`, tz);
}

/**
 * Reminders that fall in [fromMs, toMs). Events (and other dated items)
 * remind for every occurrence; tasks only for their current due date (or
 * time block), and only while open.
 */
export function remindersBetween(items: Iterable<Item>, fromMs: number, toMs: number, tz: string = DEFAULT_TZ): DueReminder[] {
  const out: DueReminder[] = [];
  for (const item of items) {
    if (item.deletedAt || item.reminders.length === 0) continue;
    let starts: { key: string; start: string }[];
    if (item.type === 'task') {
      const anchor = item.due ?? item.start;
      if (CLOSED_STATUSES.has(item.status ?? '') || !anchor) continue;
      starts = [{ key: anchor, start: anchor.length > 10 ? normalizeLocal(anchor, tz) : anchor }];
    } else {
      if (!item.start) continue;
      const maxOffset = Math.max(...item.reminders);
      const from = addDays(msToLocal(fromMs, tz).slice(0, 10), -1);
      const to = addDays(msToLocal(toMs + maxOffset * 60_000, tz).slice(0, 10), 1);
      starts = occurrencesBetween({ start: item.start, end: item.end, rrule: item.rrule, exdates: item.exdates }, from, to, tz);
    }
    for (const { key, start } of starts) {
      const base = reminderBase(start, tz);
      for (const offset of item.reminders) {
        const at = base - offset * 60_000;
        if (at >= fromMs && at < toMs) out.push({ itemId: item.id, key, offset, at, start });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
