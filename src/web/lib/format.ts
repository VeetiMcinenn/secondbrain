// Date and time formatting for the interface. Finnish conventions in both
// languages: day.month.year, 24-hour clock, weeks starting on Monday with ISO
// week numbers. Finnish uses a period in times (13.00), English a colon (13:00).
import { addDays, diffDays, isoWeek } from '../../core/time.ts';

export type Lang = 'en' | 'fi';

const LOCALE: Record<Lang, string> = { en: 'en-GB', fi: 'fi-FI' };

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(lang: Lang, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = lang + JSON.stringify(options);
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', ...options });
    formatters.set(key, f);
  }
  return f;
}

/** 'YYYY-MM-DD' as a UTC Date, for formatting names only. */
function utc(date: string): Date {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function weekdayName(date: string, lang: Lang, style: 'short' | 'long' = 'short'): string {
  return fmt(lang, { weekday: style }).format(utc(date)).replace(/\.$/, '');
}

/** Monday-first weekday names. */
export function weekdayNames(lang: Lang, style: 'short' | 'long' | 'narrow' = 'short'): string[] {
  return Array.from({ length: 7 }, (_, i) => fmt(lang, { weekday: style }).format(utc(addDays('2024-01-01', i))));
}

export function monthName(date: string, lang: Lang, style: 'long' | 'short' = 'long'): string {
  return fmt(lang, { month: style }).format(utc(date));
}

/** "December 2026" / "joulukuu 2026" */
export function monthYear(date: string, lang: Lang): string {
  const name = monthName(date, lang);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${date.slice(0, 4)}`;
}

/** Numeric date: 7.12.2026, or 7.12. when the year is the current one. */
export function numericDate(date: string, today?: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  if (today && today.slice(0, 4) === date.slice(0, 4)) return `${d}.${m}.`;
  return `${d}.${m}.${y}`;
}

/** "ma 7.12." / "Mon 7.12." (year added when not the current year). */
export function dayLabel(date: string, lang: Lang, today?: string): string {
  return `${weekdayName(date, lang)} ${numericDate(date, today)}`;
}

/** 13.00 (fi) / 13:00 (en) from 'YYYY-MM-DDTHH:mm' or 'HH:mm'. */
export function timeLabel(local: string, lang: Lang): string {
  const hm = local.length > 5 ? local.slice(11, 16) : local;
  return lang === 'fi' ? hm.replace(':', '.') : hm;
}

const RELATIVE: Record<Lang, Record<number, string>> = {
  en: { [-1]: 'Yesterday', 0: 'Today', 1: 'Tomorrow' },
  fi: { [-1]: 'Eilen', 0: 'Tänään', 1: 'Huomenna' },
};

/** "Today", "Tomorrow", "Yesterday", otherwise weekday + date. */
export function relativeDay(date: string, today: string, lang: Lang): string {
  const diff = diffDays(today, date.slice(0, 10));
  return RELATIVE[lang][diff] ?? dayLabel(date, lang, today);
}

/** A due date or date-time, relative where helpful: "Today 23.59", "Fri 11.12.". */
export function dueLabel(due: string, today: string, lang: Lang): string {
  const day = relativeDay(due, today, lang);
  return due.length > 10 ? `${day} ${timeLabel(due, lang)}` : day;
}

export function weekLabel(date: string, lang: Lang, short = false): string {
  const { week } = isoWeek(date);
  if (short) return lang === 'fi' ? `vk ${week}` : `W${week}`;
  return lang === 'fi' ? `Viikko ${week}` : `Week ${week}`;
}

/** A full date for headings: "Monday 7 December 2026" / "Maanantai 7. joulukuuta 2026". */
export function longDate(date: string, lang: Lang): string {
  const weekday = weekdayName(date, lang, 'long');
  const rest = fmt(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(utc(date));
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${rest}`;
}

/** Relative age of a UTC timestamp: "just now", "5 min ago", "3 h ago", or a date. */
export function ago(iso: string, now: number, lang: Lang, today?: string, tz = 'Europe/Helsinki'): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return lang === 'fi' ? 'juuri nyt' : 'just now';
  if (minutes < 60) return lang === 'fi' ? `${minutes} min sitten` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return lang === 'fi' ? `${hours} t sitten` : `${hours} h ago`;
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );
  return numericDate(local, today);
}

/** How an item is named in lists: journal entries show their date ("ma 7.12.2026"). */
export function itemLabel(item: { type: string; title: string; start: string | null }, lang: Lang): string {
  if (item.type === 'journal' && item.start) return `${weekdayName(item.start, lang)} ${numericDate(item.start)}`;
  return item.title;
}
