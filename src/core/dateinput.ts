// Natural date entry in Finnish and English, used wherever a date is typed:
// "tänään", "tomorrow", "pe", "next mon", "ensi viikko", "+3", "+2w",
// "15.12.", "15.12.2026", "2026-12-15", each optionally followed by a time
// ("14", "14.30", "14:30", "klo 9"). Also quick-add for tasks:
// "Submit essay @pe 14 #school !1".
import { addDays, addMonths, isDate, startOfWeek, weekday } from './time.ts';
import { cleanTitle, normalizeTags } from './text.ts';

export interface ParsedDate {
  date: string;
  time: string | null;
}

const WEEKDAYS: Record<string, number> = {
  ma: 1, maanantai: 1, maanantaina: 1, mon: 1, monday: 1,
  ti: 2, tiistai: 2, tiistaina: 2, tue: 2, tues: 2, tuesday: 2,
  ke: 3, keskiviikko: 3, keskiviikkona: 3, wed: 3, wednesday: 3,
  to: 4, torstai: 4, torstaina: 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  pe: 5, perjantai: 5, perjantaina: 5, fri: 5, friday: 5,
  la: 6, lauantai: 6, lauantaina: 6, sat: 6, saturday: 6,
  su: 7, sunnuntai: 7, sunnuntaina: 7, sun: 7, sunday: 7,
};

const RELATIVE: Record<string, number> = {
  today: 0, tod: 0, tänään: 0, tanaan: 0, nyt: 0, now: 0,
  tomorrow: 1, tom: 1, tmr: 1, huomenna: 1, huom: 1,
  yesterday: -1, eilen: -1,
  ylihuomenna: 2,
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** "14", "14.30", "14:30", "9", "klo 9.15" → "14:00" etc. */
export function parseTime(text: string): string | null {
  const m = /^(?:klo\s*|at\s*|@\s*)?(\d{1,2})(?:[.:](\d{2}))?$/i.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

function parseDatePart(text: string, today: string): string | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return null;
  if (t in RELATIVE) return addDays(today, RELATIVE[t]);
  if (isDate(t)) return t;

  // +3, +3d, +3pv, +2w, +2vk, +1m, -1
  const rel = /^([+-])\s*(\d{1,3})\s*(d|pv|päivä[äa]?|days?|w|vk|viikkoa?|weeks?|m|kk|kuukautta|months?)?$/.exec(t);
  if (rel) {
    const n = Number(rel[2]) * (rel[1] === '-' ? -1 : 1);
    const unit = rel[3] ?? 'd';
    if (/^(w|vk|viikkoa?|weeks?)$/.test(unit)) return addDays(today, n * 7);
    if (/^(m|kk|kuukautta|months?)$/.test(unit)) return addMonths(today, n);
    return addDays(today, n);
  }

  // in 3 days / 3 päivän päästä
  const inDays = /^(?:in )?(\d{1,3}) (?:days?|päivän päästä)$/.exec(t);
  if (inDays) return addDays(today, Number(inDays[1]));

  // next week / ensi viikko → Monday of next week
  if (/^(next week|ensi viikko|ensi viikolla)$/.test(t)) return addDays(startOfWeek(today), 7);
  if (/^(next month|ensi kuussa|ensi kuu)$/.test(t)) return addMonths(today.slice(0, 8) + '01', 1);

  // weekday: the next such day after today; "next"/"ensi" + weekday: that day in next week
  const wd = /^(?:(next|ensi) )?([a-zäö]+)$/.exec(t);
  if (wd && wd[2] in WEEKDAYS) {
    const target = WEEKDAYS[wd[2]];
    if (wd[1]) return addDays(startOfWeek(today), 7 + target - 1);
    const diff = (target - weekday(today) + 7) % 7 || 7;
    return addDays(today, diff);
  }

  // 15.12. / 15.12 / 15.12.2026 / 15/12 / 15.12.26
  const dm = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4})?)?\.?$/.exec(t);
  if (dm) {
    const d = Number(dm[1]);
    const m = Number(dm[2]);
    let y = dm[3] ? Number(dm[3]) : Number(today.slice(0, 4));
    if (dm[3] && dm[3].length === 2) y += 2000;
    if (dm[3]) {
      const date = `${y}-${pad(m)}-${pad(d)}`;
      return isDate(date) ? date : null;
    }
    // Without a year: the next such date that hasn't passed (29.2. waits for a leap year).
    for (let year = y; year <= y + 8; year++) {
      const date = `${year}-${pad(m)}-${pad(d)}`;
      if (isDate(date) && date >= today) return date;
    }
    return null;
  }
  return null;
}

/** Parse a typed date (and optional time). Returns null when not understood. */
export function parseDateInput(text: string, today: string): ParsedDate | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return null;
  // Full ISO date-time.
  const iso = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}[:.]\d{2})$/.exec(t);
  if (iso && isDate(iso[1])) {
    const time = parseTime(iso[2]);
    return time ? { date: iso[1], time } : null;
  }
  const date = parseDatePart(t, today);
  if (date) return { date, time: null };
  // "<date> <time>" or "<date> klo <time>": try splitting off the last one or two words.
  const words = t.split(' ');
  for (const cut of [2, 1]) {
    if (words.length <= cut) continue;
    const time = parseTime(words.slice(-cut).join(' '));
    if (!time) continue;
    const d = parseDatePart(words.slice(0, -cut).join(' '), today);
    if (d) return { date: d, time };
  }
  // A time alone means today.
  const timeOnly = /^(klo|at)\s/i.test(t) || /^\d{1,2}[.:]\d{2}$/.test(t) ? parseTime(t) : null;
  if (timeOnly) return { date: today, time: timeOnly };
  return null;
}

/** As a stored value: 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:mm'. */
export function toLocalValue(parsed: ParsedDate): string {
  return parsed.time ? `${parsed.date}T${parsed.time}` : parsed.date;
}

export interface QuickTask {
  title: string;
  tags: string[];
  priority: number;
  due: string | null;
}

/**
 * Quick-add syntax: "Submit essay @pe 14 #school !1".
 * "@" starts a date (until the next #tag or !priority), "!1"–"!3" set the
 * priority (1 = high), "#tags" become tags.
 */
export function parseTaskInput(text: string, today: string): QuickTask {
  let rest = text;
  let priority = 0;
  rest = rest.replace(/(^|\s)!([1-3])(?=\s|$)/g, (_m, pre: string, p: string) => {
    priority = 4 - Number(p);
    return pre;
  });
  const tags: string[] = [];
  rest = rest.replace(/(^|\s)#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu, (_m, pre: string, tag: string) => {
    tags.push(tag);
    return pre;
  });
  let due: string | null = null;
  const at = /(^|\s)@([^@]+)$/.exec(rest);
  if (at) {
    const parsed = parseDateInput(at[2], today);
    if (parsed) {
      due = toLocalValue(parsed);
      rest = rest.slice(0, at.index) + at[1];
    }
  }
  return { title: cleanTitle(rest), tags: normalizeTags(tags), priority, due };
}
