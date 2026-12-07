// Dates and times. Conventions used throughout the app:
// - Calendar dates are 'YYYY-MM-DD'; local date-times are 'YYYY-MM-DDTHH:mm'.
//   Both are wall-clock values in the home time zone (Europe/Helsinki by
//   default), so a weekly 10:00 lecture stays at 10:00 across DST changes.
// - Timestamps (createdAt, updatedAt, ...) are UTC ISO strings.
// - Weeks start on Monday and are numbered per ISO 8601.
import { DateTime } from 'luxon';

export const DEFAULT_TZ = 'Europe/Helsinki';
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const MINUTE = 60_000;
const DAY = 86_400_000;

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && DATE_RE.test(value) && isRealDate(value);
}

export function isDateTime(value: unknown): value is string {
  if (typeof value !== 'string' || !DATETIME_RE.test(value) || !isRealDate(value.slice(0, 10))) return false;
  const h = Number(value.slice(11, 13));
  const m = Number(value.slice(14, 16));
  return h < 24 && m < 60;
}

/** A calendar date or a local date-time. */
export function isLocal(value: unknown): value is string {
  return isDate(value) || isDateTime(value);
}

function isRealDate(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function datePart(local: string): string {
  return local.slice(0, 10);
}

export function timePart(local: string): string | null {
  return local.length > 10 ? local.slice(11, 16) : null;
}

export function isValidTimeZone(tz: string): boolean {
  return DateTime.local().setZone(tz).isValid;
}

/** Today's date in the given zone. */
export function today(tz: string = DEFAULT_TZ, now: Date = new Date()): string {
  return DateTime.fromJSDate(now, { zone: tz }).toFormat('yyyy-MM-dd');
}

/** Current local date-time ('YYYY-MM-DDTHH:mm') in the given zone. */
export function nowLocal(tz: string = DEFAULT_TZ, now: Date = new Date()): string {
  return DateTime.fromJSDate(now, { zone: tz }).toFormat("yyyy-MM-dd'T'HH:mm");
}

/** Pure calendar arithmetic on 'YYYY-MM-DD' (no time zone involved). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY).toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  return DateTime.fromISO(date, { zone: 'UTC' }).plus({ months }).toFormat('yyyy-MM-dd');
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return js === 0 ? 7 : js;
}

/** Monday of the ISO week containing the date. */
export function startOfWeek(date: string): string {
  return addDays(date, 1 - weekday(date));
}

export function startOfMonth(date: string): string {
  return date.slice(0, 8) + '01';
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** ISO 8601 week number and week-year (the week with the year's first Thursday is week 1). */
export function isoWeek(date: string): { year: number; week: number } {
  const thursday = addDays(date, 4 - weekday(date));
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor(diffDays(`${year}-01-01`, thursday) / 7) + 1;
  return { year, week };
}

function offsetMinutes(ms: number, tz: string): number {
  return DateTime.fromMillis(ms, { zone: tz }).offset;
}

/**
 * Convert a local wall-clock value to a UTC instant (epoch ms), following RFC 5545:
 * - a time that occurs twice (autumn DST change) resolves to the first occurrence;
 * - a time that does not exist (spring DST gap) is interpreted with the offset
 *   from before the gap, i.e. 03:30 becomes 04:30.
 * A date without a time means local midnight.
 */
export function localToMs(local: string, tz: string = DEFAULT_TZ): number {
  const [y, mo, d] = local.slice(0, 10).split('-').map(Number);
  const h = local.length > 10 ? Number(local.slice(11, 13)) : 0;
  const mi = local.length > 10 ? Number(local.slice(14, 16)) : 0;
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const before = offsetMinutes(naive - DAY, tz);
  const after = offsetMinutes(naive + DAY, tz);
  const candidates = [...new Set([before, after])]
    .map((offset) => naive - offset * MINUTE)
    .filter((ms) => offsetMinutes(ms, tz) * MINUTE === naive - ms);
  if (candidates.length > 0) return Math.min(...candidates);
  return naive - before * MINUTE;
}

/** UTC instant (epoch ms or ISO string) → local 'YYYY-MM-DDTHH:mm'. */
export function msToLocal(instant: number | string, tz: string = DEFAULT_TZ): string {
  const ms = typeof instant === 'number' ? instant : Date.parse(instant);
  return DateTime.fromMillis(ms, { zone: tz }).toFormat("yyyy-MM-dd'T'HH:mm");
}

/** Normalise a local date-time through the zone (moves times in a DST gap forward). */
export function normalizeLocal(local: string, tz: string = DEFAULT_TZ): string {
  if (local.length <= 10) return local;
  return msToLocal(localToMs(local, tz), tz);
}

/** Add real minutes to a local date-time (DST-aware). */
export function addMinutesLocal(local: string, minutes: number, tz: string = DEFAULT_TZ): string {
  return msToLocal(localToMs(local, tz) + minutes * MINUTE, tz);
}

/** Real minutes between two local values. */
export function minutesBetween(a: string, b: string, tz: string = DEFAULT_TZ): number {
  return Math.round((localToMs(b, tz) - localToMs(a, tz)) / MINUTE);
}

/** Sort key that orders a date before date-times on the same day. */
export function compareLocal(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
