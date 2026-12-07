// Finnish public holidays and the two eves most people have off
// (Midsummer Eve, Christmas Eve), for the Today page. Movable feasts follow
// Easter (Gregorian computus); Midsummer and All Saints' Day fall on fixed
// weekday windows.
import { addDays } from './time.ts';

export type Holiday =
  | 'newYear'
  | 'epiphany'
  | 'goodFriday'
  | 'easter'
  | 'easterMonday'
  | 'mayDay'
  | 'ascension'
  | 'pentecost'
  | 'midsummerEve'
  | 'midsummer'
  | 'allSaints'
  | 'independence'
  | 'christmasEve'
  | 'christmas'
  | 'boxingDay';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday

/** Easter Sunday (anonymous Gregorian algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

/** The first date from `start` (inclusive) that falls on the weekday. */
function firstWeekday(start: string, day: number): string {
  return addDays(start, (day - weekday(start) + 7) % 7);
}

const cache = new Map<number, { date: string; key: Holiday }[]>();

export function finnishHolidays(year: number): { date: string; key: Holiday }[] {
  const cached = cache.get(year);
  if (cached) return cached;
  const easter = easterSunday(year);
  const list: { date: string; key: Holiday }[] = [
    { date: ymd(year, 1, 1), key: 'newYear' },
    { date: ymd(year, 1, 6), key: 'epiphany' },
    { date: addDays(easter, -2), key: 'goodFriday' },
    { date: easter, key: 'easter' },
    { date: addDays(easter, 1), key: 'easterMonday' },
    { date: ymd(year, 5, 1), key: 'mayDay' },
    { date: addDays(easter, 39), key: 'ascension' },
    { date: addDays(easter, 49), key: 'pentecost' },
    { date: firstWeekday(ymd(year, 6, 19), 5), key: 'midsummerEve' },
    { date: firstWeekday(ymd(year, 6, 20), 6), key: 'midsummer' },
    { date: firstWeekday(ymd(year, 10, 31), 6), key: 'allSaints' },
    { date: ymd(year, 12, 6), key: 'independence' },
    { date: ymd(year, 12, 24), key: 'christmasEve' },
    { date: ymd(year, 12, 25), key: 'christmas' },
    { date: ymd(year, 12, 26), key: 'boxingDay' },
  ];
  list.sort((x, y) => (x.date < y.date ? -1 : 1));
  cache.set(year, list);
  return list;
}

export function holidayOn(date: string): Holiday | null {
  return finnishHolidays(Number(date.slice(0, 4))).find((h) => h.date === date)?.key ?? null;
}

/** The next holiday after `today` within `withinDays` days, if any. */
export function nextHoliday(today: string, withinDays: number): { date: string; key: Holiday } | null {
  const limit = addDays(today, withinDays);
  const year = Number(today.slice(0, 4));
  return [...finnishHolidays(year), ...finnishHolidays(year + 1)].find((h) => h.date > today && h.date <= limit) ?? null;
}
