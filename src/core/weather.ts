// Weather for the Today page, the pure parts: reading an Open-Meteo forecast
// (the server fetches it) and turning it into what a morning glance needs:
// now, the next hours, today and tomorrow, daylight, and a few practical
// hints ("rain likely 15–18", "slippery"). Times are local wall-clock times
// in the home zone (Open-Meteo is asked for them), like everywhere else.
import { addDays } from './time.ts';

export interface Hour {
  time: string;
  temp: number;
  feels: number;
  code: number;
  /** Chance of precipitation in % (null when the model does not say). */
  precipProb: number | null;
  /** mm in that hour. */
  precip: number;
  /** m/s */
  wind: number;
  isDay: boolean;
}

export interface Day {
  date: string;
  code: number;
  max: number;
  min: number;
  precipSum: number;
  precipProbMax: number | null;
  sunrise: string | null;
  sunset: string | null;
  /** Seconds of daylight. */
  daylight: number;
  windMax: number;
}

export interface Forecast {
  current: { time: string; temp: number; feels: number; code: number; wind: number; gust: number | null; precip: number; isDay: boolean };
  hourly: Hour[];
  daily: Day[];
}

/** What the server asks Open-Meteo for (keep in sync with normalizeOpenMeteo). */
export const OPEN_METEO_FIELDS = {
  current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,precipitation,is_day',
  hourly: 'temperature_2m,apparent_temperature,weather_code,precipitation_probability,precipitation,wind_speed_10m,is_day',
  daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset,daylight_duration,wind_speed_10m_max',
};

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Check and simplify an Open-Meteo /v1/forecast response. Throws when it is not one. */
export function normalizeOpenMeteo(raw: unknown): Forecast {
  const data = raw as Record<string, Record<string, unknown>> | null;
  const c = data?.current;
  const h = data?.hourly;
  const d = data?.daily;
  if (!c || !h || !d || !Array.isArray(h.time) || !Array.isArray(d.time)) throw new Error('not an Open-Meteo forecast');
  const col = (block: Record<string, unknown>, key: string, i: number): unknown => (Array.isArray(block[key]) ? (block[key] as unknown[])[i] : undefined);

  const temp = num(c.temperature_2m);
  const code = num(c.weather_code);
  if (typeof c.time !== 'string' || !LOCAL_TIME.test(c.time) || temp === null || code === null) throw new Error('the forecast has no current weather');
  const current = {
    time: c.time,
    temp,
    feels: num(c.apparent_temperature) ?? temp,
    code,
    wind: num(c.wind_speed_10m) ?? 0,
    gust: num(c.wind_gusts_10m),
    precip: num(c.precipitation) ?? 0,
    isDay: c.is_day !== 0,
  };

  const hourly: Hour[] = [];
  (h.time as unknown[]).forEach((time, i) => {
    const t = num(col(h, 'temperature_2m', i));
    const code = num(col(h, 'weather_code', i));
    if (typeof time !== 'string' || !LOCAL_TIME.test(time) || t === null || code === null) return; // beyond the model's range
    hourly.push({
      time,
      temp: t,
      feels: num(col(h, 'apparent_temperature', i)) ?? t,
      code,
      precipProb: num(col(h, 'precipitation_probability', i)),
      precip: num(col(h, 'precipitation', i)) ?? 0,
      wind: num(col(h, 'wind_speed_10m', i)) ?? 0,
      isDay: col(h, 'is_day', i) !== 0,
    });
  });

  const daily: Day[] = [];
  (d.time as unknown[]).forEach((date, i) => {
    const max = num(col(d, 'temperature_2m_max', i));
    const min = num(col(d, 'temperature_2m_min', i));
    if (typeof date !== 'string' || !DATE.test(date) || max === null || min === null) return;
    const time = (key: string) => {
      const v = col(d, key, i);
      return typeof v === 'string' && LOCAL_TIME.test(v) ? v : null;
    };
    daily.push({
      date,
      code: num(col(d, 'weather_code', i)) ?? 3,
      max,
      min,
      precipSum: num(col(d, 'precipitation_sum', i)) ?? 0,
      precipProbMax: num(col(d, 'precipitation_probability_max', i)),
      sunrise: time('sunrise'),
      sunset: time('sunset'),
      daylight: num(col(d, 'daylight_duration', i)) ?? 0,
      windMax: num(col(d, 'wind_speed_10m_max', i)) ?? 0,
    });
  });
  if (hourly.length === 0 || daily.length === 0) throw new Error('the forecast is empty');
  return { current, hourly, daily };
}

// ── Weather codes (WMO, as used by Open-Meteo) ──────────────────────────

export type Condition =
  | 'clear'
  | 'mainlyClear'
  | 'partlyCloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'freezingDrizzle'
  | 'rain'
  | 'freezingRain'
  | 'snow'
  | 'snowGrains'
  | 'showers'
  | 'snowShowers'
  | 'thunder'
  | 'thunderHail'
  | 'unknown';

const CONDITIONS: Record<number, Condition> = {
  0: 'clear',
  1: 'mainlyClear',
  2: 'partlyCloudy',
  3: 'overcast',
  45: 'fog',
  48: 'fog',
  51: 'drizzle',
  53: 'drizzle',
  55: 'drizzle',
  56: 'freezingDrizzle',
  57: 'freezingDrizzle',
  61: 'rain',
  63: 'rain',
  65: 'rain',
  66: 'freezingRain',
  67: 'freezingRain',
  71: 'snow',
  73: 'snow',
  75: 'snow',
  77: 'snowGrains',
  80: 'showers',
  81: 'showers',
  82: 'showers',
  85: 'snowShowers',
  86: 'snowShowers',
  95: 'thunder',
  96: 'thunderHail',
  99: 'thunderHail',
};

export function condition(code: number): Condition {
  return CONDITIONS[code] ?? 'unknown';
}

const FREEZING = new Set([56, 57, 66, 67]);
const SNOWY = new Set([71, 73, 75, 77, 85, 86]);
const THUNDER = new Set([95, 96, 99]);

/** An emoji for the weather (the app's line icons have no weather). */
export function weatherEmoji(code: number, isDay = true): string {
  switch (condition(code)) {
    case 'clear':
      return isDay ? '☀️' : '🌙';
    case 'mainlyClear':
      return isDay ? '🌤️' : '🌙';
    case 'partlyCloudy':
      return isDay ? '⛅' : '☁️';
    case 'overcast':
      return '☁️';
    case 'fog':
      return '🌫️';
    case 'drizzle':
    case 'showers':
      return isDay ? '🌦️' : '🌧️';
    case 'freezingDrizzle':
    case 'rain':
    case 'freezingRain':
      return '🌧️';
    case 'snow':
    case 'snowGrains':
    case 'snowShowers':
      return '🌨️';
    case 'thunder':
    case 'thunderHail':
      return '⛈️';
    default:
      return '🌡️';
  }
}

/** "−3°" with a real minus sign; never "−0°". */
export function formatTemp(celsius: number): string {
  const r = Math.round(celsius);
  return `${r < 0 ? '−' : ''}${Math.abs(r)}°`;
}

// ── The summary for the Today page ─────────────────────────────────────

export type HintKey = 'slippery' | 'thunder' | 'rain' | 'rainNow' | 'snow' | 'snowNow' | 'cold' | 'windy' | 'hot' | 'dry';

export interface WeatherHint {
  key: HintKey;
  /** Local times of a precipitation or thunder window (to = when it ends). */
  from?: string;
  to?: string;
  /** Degrees (cold, hot) or m/s (windy). */
  value?: number;
}

export interface WeatherSummary {
  now: { time: string; temp: number; feels: number; code: number; isDay: boolean; wind: number; gust: number | null };
  today: Day | null;
  tomorrow: Day | null;
  /** The next hours in three-hour steps. */
  hours: Hour[];
  sun: { rise: string | null; set: string | null; daylight: number; change: number | null; polar: 'night' | 'day' | null } | null;
  /** At most two, the most important first. */
  hints: WeatherHint[];
}

/** Minutes since the epoch of a wall-clock time (only for differences). */
function wall(local: string): number {
  return Date.UTC(+local.slice(0, 4), +local.slice(5, 7) - 1, +local.slice(8, 10), +local.slice(11, 13) || 0, +local.slice(14, 16) || 0) / 60_000;
}

function shiftHours(local: string, hours: number): string {
  return new Date((wall(local) + hours * 60) * 60_000).toISOString().slice(0, 16);
}

const isWet = (h: Hour): boolean => h.code >= 51 && ((h.precipProb ?? 100) >= 50 || h.precip >= 0.3);
const HINT_HOURS = 12;

export function summarizeWeather(f: Forecast, nowLocal: string): WeatherSummary {
  const today = nowLocal.slice(0, 10);
  const byDate = new Map(f.daily.map((d) => [d.date, d]));
  const byTime = new Map(f.hourly.map((h) => [h.time, h]));
  const thisHour = `${nowLocal.slice(0, 13)}:00`;

  // "Now": the reported current weather, unless it is old (a cached forecast while offline).
  const fresh = Math.abs(wall(f.current.time) - wall(nowLocal)) <= 90;
  const hourNow = byTime.get(thisHour);
  const now =
    fresh || !hourNow
      ? { time: f.current.time, temp: f.current.temp, feels: f.current.feels, code: f.current.code, isDay: f.current.isDay, wind: f.current.wind, gust: f.current.gust }
      : { time: hourNow.time, temp: hourNow.temp, feels: hourNow.feels, code: hourNow.code, isDay: hourNow.isDay, wind: hourNow.wind, gust: null };

  const hours: Hour[] = [];
  for (let step = 1; hours.length < 6 && step <= 24; step += 3) {
    const hour = byTime.get(shiftHours(thisHour, step));
    if (hour) hours.push(hour);
  }

  const day = byDate.get(today) ?? null;
  const yesterday = byDate.get(addDays(today, -1));
  const sun = day
    ? {
        rise: day.sunrise,
        set: day.sunset,
        daylight: day.daylight,
        change: yesterday ? day.daylight - yesterday.daylight : null,
        polar: day.daylight < 60 ? ('night' as const) : day.daylight > 86_340 ? ('day' as const) : null,
      }
    : null;

  return { now, today: day, tomorrow: byDate.get(addDays(today, 1)) ?? null, hours, sun, hints: hintsFor(f, now, day, thisHour) };
}

function hintsFor(f: Forecast, now: WeatherSummary['now'], day: Day | null, thisHour: string): WeatherHint[] {
  const end = shiftHours(thisHour, HINT_HOURS);
  const window = f.hourly.filter((h) => h.time >= thisHour && h.time < end);
  const hints: WeatherHint[] = [];

  if (FREEZING.has(now.code) || window.some((h) => FREEZING.has(h.code) && isWet(h))) hints.push({ key: 'slippery' });

  const storms = window.filter((h) => THUNDER.has(h.code));
  if (storms.length) hints.push({ key: 'thunder', from: storms[0].time, to: shiftHours(storms[storms.length - 1].time, 1) });

  const first = window.findIndex(isWet);
  if (first >= 0) {
    let last = first;
    while (last + 1 < window.length && isWet(window[last + 1])) last++;
    const run = window.slice(first, last + 1);
    const snow = run.some((h) => SNOWY.has(h.code) || h.temp <= 0);
    const ongoing = window[first].time === thisHour;
    hints.push({
      key: ongoing ? (snow ? 'snowNow' : 'rainNow') : snow ? 'snow' : 'rain',
      from: run[0].time,
      to: shiftHours(run[run.length - 1].time, 1),
    });
  }

  const coldest = Math.min(now.feels, ...window.map((h) => h.feels));
  if (coldest <= -15) hints.push({ key: 'cold', value: Math.round(coldest) });

  const windiest = Math.max(now.wind, ...window.map((h) => h.wind));
  if (windiest >= 10) hints.push({ key: 'windy', value: Math.round(windiest) });

  if (day && day.max >= 27) hints.push({ key: 'hot', value: Math.round(day.max) });

  if (hints.length === 0 && window.length >= 3) hints.push({ key: 'dry' });
  return hints.slice(0, 2);
}
