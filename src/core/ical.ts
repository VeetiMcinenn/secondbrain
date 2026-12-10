// iCalendar (RFC 5545) import and export for events and tasks.
//
// Import reads VEVENT and VTODO: times with a TZID (IANA names, the common
// Windows names Outlook writes, Mozilla-style paths), in UTC or floating;
// all-day events; DURATION; RRULE (the subset recurrence.ts supports, else
// the first occurrence only, with a warning); EXDATE; modified occurrences
// (RECURRENCE-ID); VALARM reminders; CATEGORIES; LOCATION; URL. Everything
// becomes wall-clock time in the home zone.
//
// Export writes events as VEVENT and tasks with a due date as VTODO, with
// the home zone as TZID (plus a VTIMEZONE for European and fixed-offset
// zones), so repeating events keep their wall-clock time in other apps too.
import { DateTime } from 'luxon';
import { formatRRule, parseRRule, ALL_DAY_REMINDER_TIME } from './recurrence.ts';
import { addDays, addMinutesLocal, isDate, isDateTime, isValidTimeZone, localToMs, msToLocal } from './time.ts';
import type { Item, ItemInput } from './types.ts';

// ── Reading ─────────────────────────────────────────────────────────

export interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

export interface IcsComponent {
  type: string;
  props: IcsProperty[];
  children: IcsComponent[];
}

function parseLine(line: string): IcsProperty | null {
  let i = 0;
  while (i < line.length && line[i] !== ';' && line[i] !== ':') i++;
  const name = line.slice(0, i).toUpperCase();
  const params: Record<string, string> = {};
  while (line[i] === ';') {
    i++;
    const keyStart = i;
    while (i < line.length && line[i] !== '=' && line[i] !== ':' && line[i] !== ';') i++;
    const key = line.slice(keyStart, i).toUpperCase();
    let value = '';
    if (line[i] === '=') {
      i++;
      while (i < line.length && line[i] !== ';' && line[i] !== ':') {
        if (line[i] === '"') {
          const end = line.indexOf('"', i + 1);
          value += line.slice(i + 1, end === -1 ? line.length : end);
          i = end === -1 ? line.length : end + 1;
        } else {
          value += line[i++];
        }
      }
    }
    params[key] = value;
  }
  if (line[i] !== ':' || !name) return null;
  return { name, params, value: line.slice(i + 1) };
}

/** Parse iCalendar text into components (unfolding continuation lines). */
export function parseIcs(text: string): IcsComponent[] {
  const root: IcsComponent = { type: 'ROOT', props: [], children: [] };
  const stack = [root];
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    const prop = parseLine(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN') {
      const component: IcsComponent = { type: prop.value.trim().toUpperCase(), props: [], children: [] };
      stack.at(-1)!.children.push(component);
      stack.push(component);
    } else if (prop.name === 'END') {
      if (stack.length > 1) stack.pop();
    } else {
      stack.at(-1)!.props.push(prop);
    }
  }
  return root.children;
}

export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Time zone names Outlook and Exchange write instead of IANA names. */
const WINDOWS_ZONES: Record<string, string> = {
  'FLE Standard Time': 'Europe/Helsinki',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'GTB Standard Time': 'Europe/Bucharest',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'GMT Standard Time': 'Europe/London',
  'Russian Standard Time': 'Europe/Moscow',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'China Standard Time': 'Asia/Shanghai',
  'India Standard Time': 'Asia/Kolkata',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  UTC: 'UTC',
  'Coordinated Universal Time': 'UTC',
};

function zoneOf(tzid: string | undefined): string | null {
  if (!tzid) return null;
  const clean = tzid.trim().replace(/^\/+/, '');
  if (isValidTimeZone(clean)) return clean;
  const tail = clean.split('/').slice(-2).join('/'); // "/mozilla.org/20050126_1/Europe/Helsinki"
  if (tail.includes('/') && isValidTimeZone(tail)) return tail;
  return WINDOWS_ZONES[clean] ?? null;
}

/** An iCalendar DATE or DATE-TIME as a local date or date-time in `tz`, or null. */
export function icsTime(value: string, params: Record<string, string>, tz: string, warn?: (message: string) => void): string | null {
  const v = value.trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) {
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    if (isDate(date)) return date;
    warn?.(`"${v}" is not a real date`);
    return null;
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/i.exec(v);
  if (!m) return null;
  const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  if (!isDateTime(local) || +(m[6] ?? 0) > 60) {
    warn?.(`"${v}" is not a real date and time`);
    return null;
  }
  if (m[7]) return msToLocal(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)), tz);
  const zone = zoneOf(params.TZID);
  if (params.TZID && !zone) warn?.(`unknown time zone "${params.TZID}", read as ${tz}`);
  if (!zone || zone === tz) return local;
  return msToLocal(localToMs(local, zone), tz);
}

/** An ISO 8601 / iCalendar duration in minutes (negative = before). */
export function parseDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value.trim());
  if (!m || value.trim().replace(/^[+-]/, '').toUpperCase() === 'P') return null;
  const minutes = +(m[2] ?? 0) * 10080 + +(m[3] ?? 0) * 1440 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0) + Math.round(+(m[6] ?? 0) / 60);
  return m[1] === '-' ? -minutes : minutes;
}

const MAX_REMINDER = 4 * 7 * 1440;

/** Minutes before the start that an alarm goes off, or null if it cannot be expressed. */
function alarmMinutes(alarm: IcsComponent, start: string | null, tz: string): number | null {
  const trigger = alarm.props.find((p) => p.name === 'TRIGGER');
  if (!trigger || !start) return null;
  let before: number | null = null;
  if (trigger.params.VALUE === 'DATE-TIME') {
    const at = icsTime(trigger.value, trigger.params, tz);
    if (at && at.length > 10) before = Math.round((localToMs(start.length > 10 ? start : `${start}T${ALL_DAY_REMINDER_TIME}`, tz) - localToMs(at, tz)) / 60_000);
  } else if ((trigger.params.RELATED ?? 'START').toUpperCase() === 'START') {
    const offset = parseDuration(trigger.value);
    if (offset !== null) {
      // All-day reminders here are relative to 9:00 on the day; iCalendar's are relative to midnight.
      before = start.length > 10 ? -offset : -offset + 9 * 60;
    }
  }
  return before !== null && before >= 0 && before <= MAX_REMINDER ? before : null;
}

function icsPriority(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return 0;
  return n <= 4 ? 3 : n === 5 ? 2 : 1;
}

const TODO_STATUS: Record<string, string> = { 'NEEDS-ACTION': 'todo', 'IN-PROCESS': 'doing', COMPLETED: 'done', CANCELLED: 'cancelled' };

/** The occurrence key (as exdates use it) for a local start, given the series start. */
function occurrenceKey(local: string, seriesStart: string): string {
  return seriesStart.length > 10 ? `${local.slice(0, 10)}T${seriesStart.slice(11, 16)}` : local.slice(0, 10);
}

export interface IcsImport {
  items: ItemInput[];
  /** Components that were left out (cancelled, unreadable). */
  skipped: number;
  warnings: string[];
}

export function icsToItems(text: string, tz: string): IcsImport {
  const warnings: string[] = [];
  const items: ItemInput[] = [];
  let skipped = 0;
  const components = parseIcs(text).flatMap((c) => (c.type === 'VCALENDAR' ? c.children : [c]));
  const masters = new Map<string, ItemInput>();
  const overrides: { uid: string; recurrenceId: string; input: ItemInput }[] = [];

  for (const comp of components) {
    if (comp.type !== 'VEVENT' && comp.type !== 'VTODO') continue;
    const get = (name: string) => comp.props.find((p) => p.name === name);
    const all = (name: string) => comp.props.filter((p) => p.name === name);
    const uid = get('UID')?.value.trim() || null;
    const title = unescapeText(get('SUMMARY')?.value ?? '').trim();
    const warn = (message: string) => warnings.push(`${title || uid || comp.type}: ${message}`);
    const status = get('STATUS')?.value.trim().toUpperCase();
    const body = unescapeText(get('DESCRIPTION')?.value ?? '').trim();
    const tags = [
      ...new Set(
        all('CATEGORIES')
          .flatMap((p) => p.value.split(/(?<!\\),/))
          .map((s) => unescapeText(s).trim())
          .filter(Boolean),
      ),
    ];
    const props: Record<string, unknown> = {};
    if (uid) props.icalUid = uid;
    const location = unescapeText(get('LOCATION')?.value ?? '').trim();
    if (location) props.location = location;
    const url = get('URL')?.value.trim();
    if (url && /^https?:\/\//i.test(url)) props.url = url;
    const readRule = (anchor: string | null): string | null => {
      const rule = get('RRULE')?.value.trim();
      if (!rule || !anchor) return null;
      try {
        parseRRule(rule, tz);
        return rule.toUpperCase().replace(/^RRULE:/, '');
      } catch (err) {
        warn(`repeat rule not supported (${(err as Error).message}); kept the first occurrence only`);
        return null;
      }
    };

    if (comp.type === 'VEVENT') {
      if (status === 'CANCELLED') {
        skipped++;
        continue;
      }
      const dtstart = get('DTSTART');
      const start = dtstart ? icsTime(dtstart.value, dtstart.params, tz, warn) : null;
      if (!start) {
        warn('no readable start time');
        skipped++;
        continue;
      }
      const dtend = get('DTEND');
      const duration = get('DURATION');
      let end: string | null = dtend ? icsTime(dtend.value, dtend.params, tz, warn) : null;
      if (!dtend && duration) {
        const minutes = parseDuration(duration.value);
        if (minutes !== null && minutes >= 0) end = start.length > 10 ? addMinutesLocal(start, minutes, tz) : addDays(start, Math.max(0, Math.round(minutes / 1440)));
      }
      if (start.length <= 10) {
        // All day: DTEND is the day after the last day.
        end = end && end.length <= 10 && end > start ? addDays(end, -1) : start;
      } else if (!end || end.length <= 10 || end < start) {
        end = start;
      }
      const rrule = readRule(start);
      const exdates = rrule
        ? [
            ...new Set(
              all('EXDATE')
                .flatMap((p) => p.value.split(',').map((v) => icsTime(v, p.params, tz, warn)))
                .filter((v): v is string => !!v)
                .map((v) => occurrenceKey(v, start)),
            ),
          ]
        : [];
      const reminders = [...new Set(comp.children.filter((c) => c.type === 'VALARM').map((a) => alarmMinutes(a, start, tz)).filter((n): n is number => n !== null))];
      const input: ItemInput = { type: 'event', title: title || 'Untitled', body, start, end, rrule, exdates, reminders, tags, props };
      const rid = get('RECURRENCE-ID');
      const recurrenceId = rid ? icsTime(rid.value, rid.params, tz, warn) : null;
      if (uid && recurrenceId) {
        overrides.push({ uid, recurrenceId, input: { ...input, rrule: null, exdates: [], props: { ...props, icalUid: `${uid}#${recurrenceId}` } } });
        continue;
      }
      if (uid) masters.set(uid, input);
      items.push(input);
    } else {
      const due = get('DUE') ? icsTime(get('DUE')!.value, get('DUE')!.params, tz, warn) : null;
      const completed = get('COMPLETED')?.value.trim();
      const completedAt =
        completed && /^\d{8}T\d{6}Z$/i.test(completed)
          ? new Date(Date.UTC(+completed.slice(0, 4), +completed.slice(4, 6) - 1, +completed.slice(6, 8), +completed.slice(9, 11), +completed.slice(11, 13), +completed.slice(13, 15))).toISOString()
          : null;
      const taskStatus = TODO_STATUS[status ?? ''] ?? 'todo';
      const reminders = [...new Set(comp.children.filter((c) => c.type === 'VALARM').map((a) => alarmMinutes(a, due, tz)).filter((n): n is number => n !== null))];
      items.push({
        type: 'task',
        title: title || 'Untitled',
        body,
        due,
        status: taskStatus,
        priority: icsPriority(get('PRIORITY')?.value),
        rrule: readRule(due),
        reminders,
        tags,
        props,
        completedAt: taskStatus === 'done' ? completedAt : null,
      });
    }
  }

  for (const { uid, recurrenceId, input } of overrides) {
    const master = masters.get(uid);
    if (master?.rrule && master.start) master.exdates = [...new Set([...(master.exdates ?? []), occurrenceKey(recurrenceId, master.start)])].sort();
    items.push(input);
  }
  return { items, skipped, warnings };
}

// ── Writing ─────────────────────────────────────────────────────────

export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

const encoder = new TextEncoder();

/** Fold a content line to at most 75 octets per line (never splitting a character). */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74; // the leading space counts
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const pad = (n: number): string => String(n).padStart(2, '0');
const basicDate = (date: string): string => date.slice(0, 10).replaceAll('-', '');
const basicLocal = (local: string): string => `${basicDate(local)}T${local.slice(11, 13)}${local.slice(14, 16)}00`;
const basicUtc = (iso: string | number): string => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function timeProp(name: string, local: string, tz: string): string {
  if (local.length <= 10) return `${name};VALUE=DATE:${basicDate(local)}`;
  if (tz === 'UTC') return `${name}:${basicLocal(local)}Z`;
  return `${name};TZID=${tz}:${basicLocal(local)}`;
}

function offsetMinutes(tz: string, ms: number): number {
  return DateTime.fromMillis(ms, { zone: tz }).offset;
}

/** VTIMEZONE for zones without daylight saving and for EU zones; others rely on the IANA name. */
export function vtimezone(tz: string): string[] {
  if (tz === 'UTC') return [];
  const year = new Date().getUTCFullYear();
  const jan = offsetMinutes(tz, Date.UTC(year, 0, 15));
  const jul = offsetMinutes(tz, Date.UTC(year, 6, 15));
  const fmt = (m: number) => `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}${pad(Math.abs(m) % 60)}`;
  if (jan === jul) {
    return ['BEGIN:VTIMEZONE', `TZID:${tz}`, 'BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${fmt(jan)}`, `TZOFFSETTO:${fmt(jan)}`, 'END:STANDARD', 'END:VTIMEZONE'];
  }
  if (!tz.startsWith('Europe/')) return [];
  const std = Math.min(jan, jul);
  const dst = Math.max(jan, jul);
  // EU rule: clocks change at 01:00 UTC on the last Sunday of March and of October.
  const at = (offset: number) => `${pad(Math.floor((60 + offset) / 60))}${pad((60 + offset) % 60)}00`;
  return [
    'BEGIN:VTIMEZONE',
    `TZID:${tz}`,
    'BEGIN:DAYLIGHT',
    `TZOFFSETFROM:${fmt(std)}`,
    `TZOFFSETTO:${fmt(dst)}`,
    `DTSTART:19700329T${at(std)}`,
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    `TZOFFSETFROM:${fmt(dst)}`,
    `TZOFFSETTO:${fmt(std)}`,
    `DTSTART:19701025T${at(dst)}`,
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
}

/** RFC 5545 wants UNTIL as a UTC date-time when the start has a time. */
function exportRule(rrule: string, start: string, tz: string): string {
  try {
    const rule = parseRRule(rrule, tz);
    if (rule.until && rule.until.length <= 10 && start.length > 10) rule.until = `${rule.until}T23:59`;
    return formatRRule(rule, tz);
  } catch {
    return rrule;
  }
}

function alarms(reminders: readonly number[], allDay: boolean): string[] {
  return reminders.flatMap((before) => {
    const minutes = allDay ? before - 9 * 60 : before; // all-day reminders are relative to 9:00
    const trigger = minutes === 0 ? 'PT0S' : minutes > 0 ? `-PT${minutes}M` : `PT${-minutes}M`;
    return ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:${trigger}`, 'END:VALARM'];
  });
}

function common(item: Item): string[] {
  const lines = [
    `UID:${typeof item.props.icalUid === 'string' && !item.props.icalUid.includes('#') ? escapeText(item.props.icalUid) : `${item.id}@secondbrain`}`,
    `DTSTAMP:${basicUtc(item.updatedAt)}`,
    `CREATED:${basicUtc(item.createdAt)}`,
    `LAST-MODIFIED:${basicUtc(item.updatedAt)}`,
    `SUMMARY:${escapeText(item.title)}`,
  ];
  if (item.body.trim()) lines.push(`DESCRIPTION:${escapeText(item.body.trim())}`);
  if (typeof item.props.location === 'string' && item.props.location) lines.push(`LOCATION:${escapeText(item.props.location)}`);
  if (typeof item.props.url === 'string' && item.props.url) lines.push(`URL:${item.props.url}`);
  if (item.tags.length) lines.push(`CATEGORIES:${item.tags.map(escapeText).join(',')}`);
  return lines;
}

export function itemsToIcs(items: Iterable<Item>, tz: string, options: { name?: string } = {}): string {
  const body: string[] = [];
  let zoned = false;
  for (const item of items) {
    if (item.deletedAt) continue;
    if (item.type === 'event' && item.start) {
      const allDay = item.start.length <= 10;
      zoned ||= !allDay;
      body.push('BEGIN:VEVENT', ...common(item), timeProp('DTSTART', item.start, tz));
      if (allDay) body.push(timeProp('DTEND', addDays((item.end ?? item.start).slice(0, 10), 1), tz));
      else body.push(timeProp('DTEND', item.end && item.end.length > 10 && item.end >= item.start ? item.end : item.start, tz));
      if (item.rrule) {
        body.push(`RRULE:${exportRule(item.rrule, item.start, tz)}`);
        for (const ex of item.exdates) body.push(timeProp('EXDATE', ex, tz));
      }
      body.push(...alarms(item.reminders, allDay), 'END:VEVENT');
    } else if (item.type === 'task' && item.due) {
      const allDay = item.due.length <= 10;
      zoned ||= !allDay;
      const status = item.status === 'done' ? 'COMPLETED' : item.status === 'cancelled' ? 'CANCELLED' : item.status === 'doing' ? 'IN-PROCESS' : 'NEEDS-ACTION';
      body.push('BEGIN:VTODO', ...common(item), timeProp('DUE', item.due, tz), `STATUS:${status}`);
      if (item.priority > 0) body.push(`PRIORITY:${item.priority === 3 ? 1 : item.priority === 2 ? 5 : 9}`);
      if (item.completedAt && item.status === 'done') body.push(`COMPLETED:${basicUtc(item.completedAt)}`);
      if (item.rrule) body.push(`RRULE:${exportRule(item.rrule, item.due, tz)}`);
      body.push(...alarms(item.reminders, allDay), 'END:VTODO');
    }
  }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Second Brain//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(options.name ?? 'Second Brain')}`,
    `X-WR-TIMEZONE:${tz}`,
    ...(zoned ? vtimezone(tz) : []),
    ...body,
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
