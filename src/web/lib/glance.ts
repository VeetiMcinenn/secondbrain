// The shape of today at a glance, for the morning briefing: what is on now,
// the next event and the free time before it, how many are left. Events only
// (your own and subscribed calendars); time blocks and deadlines are
// flexible, so they do not make you "busy".
import type { CalEntry } from './calendar.ts';

export interface Glance {
  /** A timed event going on right now. */
  now: CalEntry | null;
  /** The next timed event starting later today. */
  next: CalEntry | null;
  /** Minutes until `next` when nothing is on now. */
  freeMinutes: number | null;
  /** Events today, all-day ones included. */
  count: number;
  /** Timed events today that have not ended yet. */
  remaining: number;
  /** When the last timed event of today ends. */
  lastEnd: string | null;
}

/** Wall-clock minutes (only for differences within a day). */
function minutes(local: string): number {
  return Date.UTC(+local.slice(0, 4), +local.slice(5, 7) - 1, +local.slice(8, 10), +local.slice(11, 13) || 0, +local.slice(14, 16) || 0) / 60_000;
}

export function dayGlance(entries: CalEntry[], today: string, nowLocal: string): Glance {
  const events = entries.filter((e) => e.kind === 'event');
  const timed = events.filter((e) => !e.allDay && e.end > today && e.start.slice(0, 10) <= today).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const now = timed.find((e) => e.start <= nowLocal && nowLocal < e.end) ?? null;
  const next = timed.find((e) => e.start > nowLocal && e.start.slice(0, 10) === today) ?? null;
  const ends = timed.map((e) => e.end).sort();
  return {
    now,
    next,
    freeMinutes: !now && next ? minutes(next.start) - minutes(nowLocal) : null,
    count: events.length,
    remaining: timed.filter((e) => e.end > nowLocal).length,
    lastEnd: ends.at(-1) ?? null,
  };
}

/** The first event of a day: the earliest timed one, else an all-day one. */
export function firstEvent(entries: CalEntry[], date: string): CalEntry | null {
  const events = entries.filter((e) => e.kind === 'event');
  const timed = events.filter((e) => !e.allDay && e.start.slice(0, 10) === date).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return timed[0] ?? events.find((e) => e.allDay && e.start <= date && date <= e.end) ?? null;
}

/** "3 h 30 min" / "3 t 30 min". */
export function durationText(totalMinutes: number, lang: 'fi' | 'en'): string {
  const total = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hours = `${h} ${lang === 'fi' ? 't' : 'h'}`;
  if (h === 0) return `${m} min`;
  return m === 0 ? hours : `${hours} ${m} min`;
}

/** Morning, afternoon or evening by the local hour. */
export function partOfDay(nowLocal: string): 'morning' | 'afternoon' | 'evening' {
  const hour = Number(nowLocal.slice(11, 13));
  if (hour >= 4 && hour < 11) return 'morning';
  return hour >= 11 && hour < 18 ? 'afternoon' : 'evening';
}
