// Recurrence rules in plain words (English and Finnish) and the presets
// offered in the "Repeat" menu.
import { DAY_CODES, parseRRule, type RRule } from '../../core/recurrence.ts';
import { daysInMonth, weekday } from '../../core/time.ts';
import { numericDate, type Lang } from './format.ts';

const DAY_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_FI = ['maanantai', 'tiistai', 'keskiviikko', 'torstai', 'perjantai', 'lauantai', 'sunnuntai'];
/** "on Mondays" in Finnish is an adverb: maanantaisin. */
const DAYS_FI = ['maanantaisin', 'tiistaisin', 'keskiviikkoisin', 'torstaisin', 'perjantaisin', 'lauantaisin', 'sunnuntaisin'];
const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Genitive month names: "maaliskuun viimeinen sunnuntai". */
const MONTH_FI = ['tammikuun', 'helmikuun', 'maaliskuun', 'huhtikuun', 'toukokuun', 'kesäkuun', 'heinäkuun', 'elokuun', 'syyskuun', 'lokakuun', 'marraskuun', 'joulukuun'];
const ORD_EN: Record<number, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', [-1]: 'last', [-2]: 'second to last' };
const ORD_FI: Record<number, string> = { 1: 'ensimmäinen', 2: 'toinen', 3: 'kolmas', 4: 'neljäs', 5: 'viides', [-1]: 'viimeinen', [-2]: 'toiseksi viimeinen' };
const WORKDAYS = 'MO,TU,WE,TH,FR';

function list(items: string[], lang: Lang): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${lang === 'fi' ? 'ja' : 'and'} ${items[items.length - 1]}`;
}

const isWorkdays = (rule: RRule): boolean =>
  rule.byDay.length === 5 && rule.byDay.every((d) => d.n === 0) && rule.byDay.map((d) => DAY_CODES[d.day - 1]).join(',') === WORKDAYS;

function every(unit: 'day' | 'week' | 'month' | 'year', n: number, lang: Lang): string {
  if (lang === 'fi') {
    const fi = { day: 'päivä', week: 'viikko', month: 'kuukausi', year: 'vuosi' }[unit];
    return n === 1 ? `Joka ${fi}` : `Joka ${n}. ${fi}`;
  }
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}

/** Finnish "n:nneksi" for counting from the end: toiseksi, kolmanneksi … viimeinen. */
const NTH_LAST_FI: Record<number, string> = { 2: 'toiseksi', 3: 'kolmanneksi', 4: 'neljänneksi', 5: 'viidenneksi' };

/** "first", "last", "third to last" / "ensimmäinen", "viimeinen", "kolmanneksi viimeinen". */
function ordinal(n: number, lang: Lang): string {
  const fixed = (lang === 'fi' ? ORD_FI : ORD_EN)[n];
  if (fixed) return fixed;
  if (n < 0) {
    const k = -n;
    if (lang === 'fi') return `${NTH_LAST_FI[k] ?? `${k}.`} viimeinen`;
    const suffix = k % 10 === 1 && k % 100 !== 11 ? 'st' : k % 10 === 2 && k % 100 !== 12 ? 'nd' : k % 10 === 3 && k % 100 !== 13 ? 'rd' : 'th';
    return `${ORD_EN[k] ?? `${k}${suffix}`} to last`;
  }
  return lang === 'fi' ? `${n}.` : `#${n}`;
}

function nthDay(n: number, day: number, lang: Lang): string {
  return `${ordinal(n, lang)} ${(lang === 'fi' ? DAY_FI : DAY_EN)[day - 1]}`;
}

function monthDay(md: number, lang: Lang): string {
  if (md < 0) return lang === 'fi' ? `${ordinal(md, lang)} päivä` : `the ${ordinal(md, lang)} day`;
  return lang === 'fi' ? `${md}. päivä` : `day ${md}`;
}

/**
 * "Every week on Tuesday and Thursday" / "Joka viikko tiistaisin ja torstaisin".
 * `start` (the first occurrence) fills in the day a plain rule repeats on.
 */
export function describeRRule(rrule: string, lang: Lang, start?: string | null): string {
  let rule: RRule;
  try {
    rule = parseRRule(rrule);
  } catch {
    return rrule;
  }
  const fi = lang === 'fi';
  const date = start?.slice(0, 10) ?? null;
  let text: string;
  const simple = !rule.bySetPos.length;
  switch (rule.freq) {
    case 'DAILY':
      text = isWorkdays(rule) && rule.interval === 1 ? (fi ? 'Arkipäivisin' : 'Every weekday') : every('day', rule.interval, lang);
      break;
    case 'WEEKLY': {
      if (isWorkdays(rule) && rule.interval === 1) {
        text = fi ? 'Arkipäivisin' : 'Every weekday';
        break;
      }
      const days = rule.byDay.length ? rule.byDay.map((d) => d.day) : date ? [weekday(date)] : [];
      const names = days.map((d) => (fi ? DAYS_FI : DAY_EN)[d - 1]);
      text = every('week', rule.interval, lang) + (names.length ? (fi ? ` ${list(names, lang)}` : ` on ${list(names, lang)}`) : '');
      break;
    }
    case 'MONTHLY': {
      text = fi ? (rule.interval === 1 ? 'Joka kuukauden' : `Joka ${rule.interval}. kuukauden`) : every('month', rule.interval, lang);
      if (rule.byDay.length === 1 && rule.byDay[0].n !== 0 && !rule.byMonthDay.length && simple) {
        text += fi ? ` ${nthDay(rule.byDay[0].n, rule.byDay[0].day, lang)}` : ` on the ${nthDay(rule.byDay[0].n, rule.byDay[0].day, lang)}`;
      } else if (isWorkdays(rule) && rule.bySetPos.length === 1 && rule.bySetPos[0] === -1) {
        text += fi ? ' viimeinen arkipäivä' : ' on the last weekday';
      } else if (rule.byMonthDay.length === 1 && !rule.byDay.length && simple) {
        text += fi ? ` ${monthDay(rule.byMonthDay[0], lang)}` : ` on ${monthDay(rule.byMonthDay[0], lang)}`;
      } else if (!rule.byDay.length && !rule.byMonthDay.length && date && simple) {
        text += fi ? ` ${monthDay(Number(date.slice(8, 10)), lang)}` : ` on ${monthDay(Number(date.slice(8, 10)), lang)}`;
      } else {
        text = every('month', rule.interval, lang) + (fi ? ' (oma sääntö)' : ' (custom)');
      }
      break;
    }
    case 'YEARLY': {
      text = every('year', rule.interval, lang);
      const month = rule.byMonth.length === 1 ? rule.byMonth[0] : date ? Number(date.slice(5, 7)) : null;
      if (rule.byDay.length === 1 && rule.byDay[0].n !== 0 && month && !rule.byMonthDay.length && simple) {
        const nth = nthDay(rule.byDay[0].n, rule.byDay[0].day, lang);
        text += fi ? ` ${MONTH_FI[month - 1]} ${nth}` : ` on the ${nth} of ${MONTH_EN[month - 1]}`;
      } else if (!rule.byDay.length && rule.byMonth.length <= 1 && rule.byMonthDay.length <= 1 && (rule.byMonth.length || !rule.byMonthDay.length) && month && simple) {
        const day = rule.byMonthDay[0] ?? (date ? Number(date.slice(8, 10)) : null);
        if (day && day > 0) text += fi ? ` ${day}.${month}.` : ` on ${day}.${month}.`;
      } else text += fi ? ' (oma sääntö)' : ' (custom)';
      break;
    }
  }
  if (rule.count !== null) text += fi ? `, ${rule.count} kertaa` : `, ${rule.count} times`;
  if (rule.until) text += fi ? `, ${numericDate(rule.until)} asti` : `, until ${numericDate(rule.until)}`;
  return text;
}

/** Split a rule into its pattern and its end (UNTIL or COUNT). */
export function splitEnd(rrule: string): { base: string; until: string | null; count: number | null } {
  const rule = parseRRule(rrule);
  const parts = rrule
    .toUpperCase()
    .replace(/^RRULE:/, '')
    .split(';')
    .filter((p) => p && !p.startsWith('UNTIL=') && !p.startsWith('COUNT='));
  return { base: parts.join(';'), until: rule.until ? rule.until.slice(0, 10) : null, count: rule.count };
}

/** Put a pattern and an end back together. */
export function withEnd(base: string, until: string | null, count: number | null = null): string {
  if (until) return `${base};UNTIL=${until.slice(0, 10).replaceAll('-', '')}`;
  if (count) return `${base};COUNT=${count}`;
  return base;
}

/** Repeat options that make sense for an item starting on `start`. */
export function recurrencePresets(start: string, lang: Lang): { value: string; label: string }[] {
  const date = start.slice(0, 10);
  const code = DAY_CODES[weekday(date) - 1];
  const day = Number(date.slice(8, 10));
  const dim = daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
  const nth = day + 7 > dim ? -1 : Math.ceil(day / 7);
  return [
    'FREQ=DAILY',
    `FREQ=WEEKLY;BYDAY=${WORKDAYS}`,
    `FREQ=WEEKLY;BYDAY=${code}`,
    `FREQ=WEEKLY;INTERVAL=2;BYDAY=${code}`,
    `FREQ=MONTHLY;BYMONTHDAY=${day}`,
    `FREQ=MONTHLY;BYDAY=${nth}${code}`,
    'FREQ=YEARLY',
  ].map((value) => ({ value, label: describeRRule(value, lang, date) }));
}

/** Reminder offsets offered in the menu (minutes before). */
export const REMINDER_PRESETS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];

/**
 * "15 min before" / "15 min ennen". All-day items are reminded relative to
 * 9.00 on the day, so their labels say so.
 */
export function reminderLabel(minutes: number, allDay: boolean, lang: Lang): string {
  const fi = lang === 'fi';
  const weeks = minutes / 10080;
  const days = minutes / 1440;
  if (allDay && minutes % 1440 === 0) {
    const at = fi ? 'klo 9.00' : 'at 9:00';
    if (minutes === 0) return fi ? `Samana päivänä ${at}` : `On the day ${at}`;
    if (days === 1) return fi ? `Edellisenä päivänä ${at}` : `The day before ${at}`;
    if (Number.isInteger(weeks)) return fi ? `${weeks} vk ennen ${at}` : `${weeks} week${weeks > 1 ? 's' : ''} before ${at}`;
    return fi ? `${days} päivää ennen ${at}` : `${days} days before ${at}`;
  }
  if (minutes === 0) return fi ? 'Ajankohtana' : 'At the time';
  if (minutes < 60) return fi ? `${minutes} min ennen` : `${minutes} min before`;
  if (Number.isInteger(weeks)) return fi ? `${weeks} vk ennen` : `${weeks} week${weeks > 1 ? 's' : ''} before`;
  if (Number.isInteger(days)) return fi ? `${days} pv ennen` : `${days} day${days > 1 ? 's' : ''} before`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return fi ? `${h} t ennen` : `${h} h before`;
  return fi ? `${h} t ${m} min ennen` : `${h} h ${m} min before`;
}
