// The morning briefing at the top of the Today page: the shape of the day
// (what is on now, free time until the next event, tasks, holidays) next to
// the weather, daylight and a few practical hints. The weather needs a place
// (chosen here or in Settings); nothing is fetched before that.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { holidayOn, nextHoliday } from '../../core/holidays.ts';
import { planForDay } from '../../core/tasks.ts';
import { addDays, msToLocal } from '../../core/time.ts';
import { condition, formatTemp, summarizeWeather, weatherEmoji, type Forecast, type WeatherHint } from '../../core/weather.ts';
import { api } from '../app/api.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { store, useStore } from '../app/store.ts';
import { dayLabel, timeLabel, type Lang } from '../lib/format.ts';
import { coversDay } from '../lib/calendar.ts';
import { dayGlance, durationText, firstEvent, partOfDay } from '../lib/glance.ts';
import { useCalendarEntries } from '../views/CalendarView.tsx';
import { Icon } from './Icon.tsx';

export interface Place {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

interface Report {
  place: Place | null;
  forecast: Forecast | null;
  fetchedAt: string | null;
  error: string | null;
}

/** The place in settings, if it looks like one. */
export function placeOf(value: unknown): Place | null {
  const v = value as Partial<Place> | null;
  return v && typeof v === 'object' && typeof v.lat === 'number' && typeof v.lon === 'number'
    ? { name: String(v.name ?? ''), region: String(v.region ?? ''), lat: v.lat, lon: v.lon }
    : null;
}

const keyOf = (place: Place | null) => (place ? `${place.lat},${place.lon}` : null);

// The last report, so coming back to Today shows the weather at once.
let lastReport: Report | null = null;

/** The weather report for the place; refreshed every 15 minutes (the server caches for 30). */
function useWeather(place: Place | null): Report | null {
  const key = keyOf(place);
  const [report, setReport] = useState<Report | null>(() => (lastReport && keyOf(lastReport.place) === key ? lastReport : null));
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 15 * 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    let retries = 0;
    const load = () =>
      api<Report>('GET', '/api/weather').then(
        (r) => {
          if (!alive) return;
          // Just after choosing a place the server may not have saved it yet.
          if (keyOf(r.place) !== key && retries++ < 3) {
            setTimeout(load, 400);
            return;
          }
          lastReport = r;
          setReport(r);
        },
        (err) => alive && setReport({ place, forecast: null, fetchedAt: null, error: (err as Error).message }),
      );
    load();
    return () => {
      alive = false;
    };
  }, [key, tick]);
  return key && report && keyOf(report.place) === key ? report : null;
}

export function MorningBriefing() {
  const s = useStore();
  const place = placeOf(s.settings.weatherPlace);
  const showWeather = !!place || s.settings.weatherHidden !== true;
  return (
    <section className={`briefing${showWeather ? '' : ' no-weather'}`}>
      <DayGlance />
      {showWeather && (place ? <WeatherPanel place={place} /> : <WeatherSetup />)}
    </section>
  );
}

function DayGlance() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(60_000);
  const today = s.today();
  const nowLocal = msToLocal(now, s.tz);
  const tomorrow = addDays(today, 1);
  const entries = useCalendarEntries(today, tomorrow);
  const g = useMemo(() => dayGlance(entries.filter((e) => coversDay(e, today)), today, nowLocal), [entries, today, nowLocal]);
  const nextDay = useMemo(() => firstEvent(entries, tomorrow), [entries, tomorrow]);
  const plan = useMemo(() => planForDay(s.items.values(), today, 0), [s.version, today]);
  const tasks = plan.dueToday.length + plan.scheduledToday.length;
  const holiday = holidayOn(today);
  const upcoming = holiday ? null : nextHoliday(today, 7);
  const where = (location: unknown) => (typeof location === 'string' && location ? ` · ${location}` : '');

  let schedule: string;
  if (g.now) schedule = t('briefing.now', { title: g.now.item.title, time: timeLabel(g.now.end, lang) }) + where(g.now.item.props?.location);
  else if (g.next && (g.freeMinutes ?? 0) >= 45)
    schedule =
      t('briefing.freeUntil', { time: timeLabel(g.next.start, lang), duration: durationText(g.freeMinutes!, lang), title: g.next.item.title }) +
      where(g.next.item.props?.location);
  else if (g.next) schedule = t('briefing.next', { title: g.next.item.title, time: timeLabel(g.next.start, lang) }) + where(g.next.item.props?.location);
  else schedule = g.count === 0 ? t('briefing.noEvents') : t('briefing.noMore');

  // Once today's events are over, the useful thing is how tomorrow starts.
  let tomorrowLine: string | null = null;
  if (!g.now && !g.next) {
    if (nextDay?.allDay) tomorrowLine = t('briefing.tomorrowAllDay', { title: nextDay.item.title });
    else if (nextDay)
      tomorrowLine = t('briefing.tomorrowFirst', { title: nextDay.item.title, time: timeLabel(nextDay.start, lang) }) + where(nextDay.item.props?.location);
    else tomorrowLine = t('briefing.tomorrowFree');
  }

  return (
    <div className="briefing-day">
      <h3>{t(`briefing.${partOfDay(nowLocal)}` as MessageKey)}</h3>
      <Line icon="calendar">{schedule}</Line>
      {g.remaining >= 2 && g.lastEnd && <p className="briefing-sub">{t('briefing.eventsLeft', { n: g.remaining, time: timeLabel(g.lastEnd, lang) })}</p>}
      {tomorrowLine && <p className="briefing-sub">{tomorrowLine}</p>}
      <Line icon="task">
        {tasks === 0 && plan.overdue.length === 0 ? t('briefing.noTasks') : t('briefing.tasks', { n: tasks })}
        {plan.overdue.length > 0 && <span className="warn-text"> · {t('briefing.overdue', { n: plan.overdue.length })}</span>}
      </Line>
      {holiday && <Line icon="flag">{t('briefing.holidayToday', { name: t(`holiday.${holiday}` as MessageKey) })}</Line>}
      {upcoming && (
        <Line icon="flag">{t('briefing.holidayNext', { name: t(`holiday.${upcoming.key}` as MessageKey), day: dayLabel(upcoming.date, lang, today) })}</Line>
      )}
    </div>
  );
}

function Line({ icon, children }: { icon: 'calendar' | 'task' | 'flag' | 'sun'; children: ReactNode }) {
  return (
    <p className="briefing-line">
      <Icon name={icon} size={15} />
      <span>{children}</span>
    </p>
  );
}

const WARN: ReadonlySet<WeatherHint['key']> = new Set(['slippery', 'thunder', 'cold', 'windy', 'hot']);
const HINT_EMOJI: Record<WeatherHint['key'], string> = {
  slippery: '⚠️',
  thunder: '⚡',
  rain: '☂️',
  rainNow: '☂️',
  snow: '❄️',
  snowNow: '❄️',
  cold: '🧣',
  windy: '💨',
  hot: '🌡️',
  dry: '🌂',
};

function hintText(hint: WeatherHint, t: ReturnType<typeof useI18n>['t'], lang: Lang): string {
  const params = {
    from: hint.from ? timeLabel(hint.from, lang) : '',
    to: hint.to ? timeLabel(hint.to, lang) : '',
    temp: hint.value !== undefined ? formatTemp(hint.value) : '',
    n: hint.value ?? 0,
  };
  return t(`weather.h.${hint.key}` as MessageKey, params);
}

function WeatherPanel({ place }: { place: Place }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(60_000);
  const report = useWeather(place);
  const heading = (
    <h3>
      {t('weather.title')} <span className="briefing-place">· {place.name}</span>
    </h3>
  );
  if (!report?.forecast) {
    return (
      <div className="briefing-weather">
        {heading}
        <p className="muted">{report?.error ? t('weather.unavailable', { error: report.error }) : t('weather.loading')}</p>
      </div>
    );
  }

  const w = summarizeWeather(report.forecast, msToLocal(now, s.tz));
  const today = s.today();
  const fetched = report.fetchedAt ? msToLocal(report.fetchedAt, s.tz) : null;
  const fetchedLabel = fetched ? (fetched.slice(0, 10) === today ? timeLabel(fetched, lang) : `${dayLabel(fetched.slice(0, 10), lang, today)} ${timeLabel(fetched, lang)}`) : '';
  const gust = w.now.gust !== null && w.now.gust >= w.now.wind + 3 ? ` (${t('weather.gusts', { n: Math.round(w.now.gust) })})` : '';
  const change = w.sun?.change != null ? Math.round(w.sun.change / 60) : 0;

  return (
    <div className="briefing-weather">
      {heading}
      <div className="weather-now">
        <span className="weather-emoji" aria-hidden="true">
          {weatherEmoji(w.now.code, w.now.isDay)}
        </span>
        <span className="weather-temp">{formatTemp(w.now.temp)}</span>
        <div className="weather-now-text">
          <div className="weather-condition">{t(`weather.c.${condition(w.now.code)}` as MessageKey)}</div>
          <div className="muted small">
            {t('weather.feels', { temp: formatTemp(w.now.feels) })} · {t('weather.wind', { n: Math.round(w.now.wind) })}
            {gust}
          </div>
          {w.today && (
            <div className="muted small">
              {t('weather.today', { min: formatTemp(w.today.min), max: formatTemp(w.today.max) })}
              {w.today.precipProbMax !== null && w.today.precipProbMax >= 20 && ` · ${t('weather.precip', { p: w.today.precipProbMax })}`}
            </div>
          )}
        </div>
      </div>
      {w.hints.map((hint) => (
        <p key={hint.key} className={`weather-hint${WARN.has(hint.key) ? ' warn' : ''}`}>
          <span aria-hidden="true">{HINT_EMOJI[hint.key]}</span> {hintText(hint, t, lang)}
        </p>
      ))}
      {w.hours.length > 0 && (
        <ol className="weather-hours">
          {w.hours.map((h) => (
            <li key={h.time} title={`${dayLabel(h.time.slice(0, 10), lang, today)} ${timeLabel(h.time, lang)}`}>
              <span className="muted small">{Number(h.time.slice(11, 13))}</span>
              <span aria-hidden="true">{weatherEmoji(h.code, h.isDay)}</span>
              <span>{formatTemp(h.temp)}</span>
              <span className="weather-pop" style={{ visibility: h.precipProb !== null && h.precipProb >= 30 ? 'visible' : 'hidden' } as CSSProperties}>
                {h.precipProb ?? 0} %
              </span>
            </li>
          ))}
        </ol>
      )}
      {w.sun && (
        <p className="weather-line">
          <Icon name="sun" size={14} />
          <span>
            {w.sun.polar === 'night'
              ? t('weather.polarNight')
              : w.sun.polar === 'day'
                ? t('weather.midnightSun')
                : `${t('weather.sun', { rise: w.sun.rise ? timeLabel(w.sun.rise, lang) : '–', set: w.sun.set ? timeLabel(w.sun.set, lang) : '–' })} · ${t('weather.daylight', {
                    length: durationText(w.sun.daylight / 60, lang),
                  })}${change !== 0 ? ` (${change > 0 ? '+' : '−'}${Math.abs(change)} min)` : ''}`}
          </span>
        </p>
      )}
      {w.tomorrow && (
        <p className="weather-line muted">
          <span aria-hidden="true">{weatherEmoji(w.tomorrow.code)}</span>
          <span>
            {t('weather.tomorrow', {
              min: formatTemp(w.tomorrow.min),
              max: formatTemp(w.tomorrow.max),
              condition: t(`weather.c.${condition(w.tomorrow.code)}` as MessageKey).toLowerCase(),
            })}
          </span>
        </p>
      )}
      <p className="weather-source muted small">
        {report.error ? <span className="warn-text">{t('weather.offline', { time: fetchedLabel })}</span> : t('weather.updated', { time: fetchedLabel })} ·{' '}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>
      </p>
    </div>
  );
}

/** First visit: ask for a place, or hide the weather. */
function WeatherSetup() {
  const { t } = useI18n();
  return (
    <div className="briefing-weather setup">
      <h3>{t('weather.title')}</h3>
      <p className="muted">{t('weather.setup')}</p>
      <PlaceSearch />
      <button className="button ghost small" onClick={() => store.updateSettings({ weatherHidden: true })}>
        {t('weather.notNow')}
      </button>
    </div>
  );
}

/** Find a town by name (Open-Meteo's place search) and use it for the weather. */
export function PlaceSearch({ onDone }: { onDone?: () => void }) {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if ([...q].length < 2) {
      setResults(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api<Place[]>('GET', `/api/weather/places?q=${encodeURIComponent(q)}&lang=${lang}`).then(
        (list) => {
          if (!alive) return;
          setResults(list);
          setError(null);
        },
        (err) => alive && setError((err as Error).message),
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, lang]);

  const pick = (place: Place) => {
    store.updateSettings({ weatherPlace: place, weatherHidden: false });
    setQuery('');
    setResults(null);
    onDone?.();
  };

  return (
    <div className="place-search">
      <input
        type="search"
        value={query}
        placeholder={t('weather.search')}
        aria-label={t('weather.search')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results?.[0]) {
            e.preventDefault();
            pick(results[0]);
          }
        }}
      />
      {error && <p className="warn-text small">{error}</p>}
      {results &&
        (results.length === 0 ? (
          <p className="muted small">{t('weather.noResults')}</p>
        ) : (
          <ul className="place-results">
            {results.map((place) => (
              <li key={`${place.lat},${place.lon},${place.name}`}>
                <button type="button" onClick={() => pick(place)}>
                  <strong>{place.name}</strong> <span className="muted">{place.region}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

/** Settings → Weather. */
export function WeatherSettings() {
  const s = useStore();
  const { t } = useI18n();
  const place = placeOf(s.settings.weatherPlace);
  const [changing, setChanging] = useState(false);
  return (
    <section className="panel weather-settings">
      <h3>{t('weather.title')}</h3>
      {place && !changing ? (
        <p>
          {t('weather.place', { place: `${place.name}${place.region ? `, ${place.region}` : ''}` })}{' '}
          <button className="button ghost small" onClick={() => setChanging(true)}>
            {t('weather.change')}
          </button>{' '}
          <button className="button ghost small" onClick={() => store.updateSettings({ weatherPlace: null, weatherHidden: true })}>
            {t('weather.remove')}
          </button>
        </p>
      ) : (
        <>
          {!place && <p className="muted">{t('weather.off')}</p>}
          <PlaceSearch onDone={() => setChanging(false)} />
        </>
      )}
      <p className="muted small">{t('weather.privacy')}</p>
    </section>
  );
}
