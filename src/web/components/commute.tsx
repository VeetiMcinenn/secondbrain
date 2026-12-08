// The commute (HSL): when to leave for the places in the calendar and how to
// get there by public transport, and back home (from GET /api/commute, which
// plans with Digitransit). The trips show on the Today page's timeline
// (components/timeline.tsx); Settings → Commute holds the starting point.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { homeFromSettings, marginFromSettings, shortEventTitle, type CommuteDay, type CommuteHome, type Leg, type Trip } from '../../core/commute.ts';
import { minutesBetween } from '../../core/time.ts';
import { api } from '../app/api.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { store, useStore } from '../app/store.ts';
import { timeLabel } from '../lib/format.ts';
import { Icon } from './Icon.tsx';

/** The latest answer for each date, so coming back to Today shows it at once. */
const latest = new Map<string, CommuteDay>();
const cacheListeners = new Set<() => void>();
let cacheVersion = 0;

function remember(date: string, day: CommuteDay): void {
  latest.set(date, day);
  cacheVersion++;
  for (const fn of cacheListeners) fn();
}

function subscribeCache(fn: () => void): () => void {
  cacheListeners.add(fn);
  return () => {
    cacheListeners.delete(fn);
  };
}

/** The last commute plan fetched for a date (by the timeline), without fetching. */
export function useCachedCommuteDay(date: string | null): CommuteDay | null {
  useSyncExternalStore(subscribeCache, () => cacheVersion);
  return date ? (latest.get(date) ?? null) : null;
}

/** The commute for a date (null: none), read again every 2 minutes and when the calendar changes. */
export function useCommuteDay(date: string | null, refresh: string): { day: CommuteDay | null; error: string | null } {
  const [state, setState] = useState<{ date: string | null; day: CommuteDay | null; error: string | null }>({ date: null, day: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && setTick((n) => n + 1), 2 * 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!date) return;
    let alive = true;
    // A short pause: calendar edits come in bursts.
    const timer = setTimeout(() => {
      api<CommuteDay>('GET', `/api/commute?date=${date}`).then(
        (day) => {
          if (!alive) return;
          remember(date, day);
          setState({ date, day, error: null });
        },
        (err) => alive && setState({ date, day: latest.get(date) ?? null, error: (err as Error).message }),
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [date, refresh, tick]);
  if (!date) return { day: null, error: null };
  return state.date === date ? state : { day: latest.get(date) ?? null, error: null };
}

/** The key that refreshes the commute plans: the starting point, the margin and any calendar change. */
export function commuteRefresh(home: CommuteHome | null, margin: unknown, version: number): string {
  return home ? `${home.lat},${home.lon},${marginFromSettings(margin)},${version}` : '';
}

/** Under the timeline: why trips are missing (events at the starting point, places not found) and failed updates. */
export function CommuteNotes({ day, error, home, tomorrow }: { day: CommuteDay | null; error: string | null; home: CommuteHome | null; tomorrow: boolean }) {
  const { t } = useI18n();
  const failure = error ?? day?.error ?? null;
  const unplaced = day?.unplaced ?? [];
  const atStart = day && day.trips.length === 0 ? (day.atStart ?? []) : [];
  if (!failure && unplaced.length === 0 && atStart.length === 0) return null;
  return (
    <div className="commute-notes">
      {atStart.length > 0 && home && (
        <p className="muted small">
          {t(tomorrow ? 'commute.atStartTomorrow' : 'commute.atStartToday', { place: home.label })} <a href="#/settings">{t('commute.startHint')}</a>
        </p>
      )}
      {unplaced.length > 0 && (
        <p className="muted small">
          {t('commute.unplaced', { places: unplaced.map((u) => `“${u.location.split('\n')[0]}” (${shortEventTitle(u.title)})`).join(', ') })}
        </p>
      )}
      {failure && <p className="warn-text small">{t('commute.failed', { error: failure })}</p>}
    </div>
  );
}

/** A trip on the Today timeline: when to leave, where to, the lines; click for every leg. */
export function TimelineTrip({ trip, past, now, leaveChip, nowLocal }: { trip: Trip; past: boolean; now: boolean; leaveChip: boolean; nowLocal: string }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const it = trip.itinerary;
  const leaveIn = leaveChip && it ? minutesBetween(nowLocal, it.start) : null;
  const transit = it ? it.legs.filter((leg) => leg.mode !== 'WALK') : [];
  return (
    <li
      className={`row agenda-row trip-row${past ? ' past' : ''}${now ? ' now' : ''}${trip.lateBy > 0 ? ' late' : ''}`}
      aria-expanded={open}
      title={t('today.tripDetails')}
      onClick={() => setOpen((v) => !v)}
    >
      <span className="agenda-time">{it ? timeLabel(it.start, lang) : '–'}</span>
      <span className="agenda-bar trip-bar" aria-hidden="true" />
      <div className="row-main">
        <div className="row-title">
          <Icon name="bus" size={13} /> → {trip.to ? trip.to.name : t('commute.home')}
          {transit.map((leg, i) => (
            <span key={i} className={`line mode-${leg.mode.toLowerCase()}`}>
              {leg.line ?? t(MODES[leg.mode] ?? 'commute.mode.other')}
            </span>
          ))}
          {leaveIn !== null && leaveIn >= -2 && leaveIn <= 90 && (
            <span className={`leave-chip${leaveIn <= 5 ? ' soon' : ''}`}>{leaveIn <= 0 ? t('commute.leaveNow') : t('commute.leaveIn', { n: leaveIn })}</span>
          )}
        </div>
        <div className="row-meta">
          {it && <span>{t('commute.arrive', { time: timeLabel(it.end, lang) })}</span>}
          {trip.next && <span>{t('commute.for', { title: shortEventTitle(trip.next.title), time: timeLabel(trip.next.start, lang) })}</span>}
          {trip.lateBy > 0 && <span className="warn-text">{t('commute.late', { n: trip.lateBy })}</span>}
          {trip.stale && <span>{t('commute.stale')}</span>}
          {!it && <span className="warn-text">{t(trip.error === 'UNAVAILABLE' ? 'commute.unavailable' : 'commute.noRoute')}</span>}
        </div>
        {open && it && <Legs legs={it.legs} />}
      </div>
    </li>
  );
}

const MODES: Record<string, MessageKey> = {
  BUS: 'commute.mode.bus',
  TRAM: 'commute.mode.tram',
  SUBWAY: 'commute.mode.subway',
  RAIL: 'commute.mode.rail',
  FERRY: 'commute.mode.ferry',
};

function Legs({ legs }: { legs: Leg[] }) {
  const { t, lang } = useI18n();
  return (
    <p className="legs">
      {legs.map((leg, i) => {
        if (leg.mode === 'WALK') {
          return (
            <span key={i} className="leg walk" title={t('commute.walk', { n: leg.minutes, m: leg.meters })}>
              🚶 {leg.minutes} min
            </span>
          );
        }
        const mode = t(MODES[leg.mode] ?? 'commute.mode.other');
        return (
          <span key={i} className="leg" title={[mode, leg.line, leg.headsign ? `→ ${leg.headsign}` : ''].filter(Boolean).join(' ')}>
            <span className={`line mode-${leg.mode.toLowerCase()}`}>{leg.line ?? mode}</span> {timeLabel(leg.start, lang)} {leg.from} → {leg.to}
            {leg.platform && <span className="muted"> ({t('commute.platform', { p: leg.platform })})</span>}
            {leg.delay !== 0 && <span className={leg.delay > 0 ? 'delay' : 'early'}> {leg.delay > 0 ? `+${leg.delay}` : `−${-leg.delay}`} min</span>}
            {leg.realtime && <span className="rt" title={t('commute.realtime')} aria-label={t('commute.realtime')} />}
          </span>
        );
      })}
    </p>
  );
}

/** Choosing the starting point, under the timeline the first time. */
export function CommuteSetup() {
  const { t } = useI18n();
  return (
    <div className="commute setup">
      <h3>
        <Icon name="bus" size={14} /> {t('commute.settingsTitle')}
      </h3>
      <p className="muted">{t('commute.setup')}</p>
      <HomeSearch />
      <button className="button ghost small" onClick={() => store.updateSettings({ commuteHidden: true })}>
        {t('commute.notNow')}
      </button>
    </div>
  );
}

/** Find the starting point by address (Digitransit's address search, through the server). */
function HomeSearch({ onDone }: { onDone?: () => void }) {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CommuteHome[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if ([...q].length < 3) {
      setResults(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api<CommuteHome[]>('GET', `/api/commute/places?q=${encodeURIComponent(q)}&lang=${lang}`).then(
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

  const pick = (home: CommuteHome) => {
    store.updateSettings({ commuteHome: home, commuteHidden: false });
    setQuery('');
    setResults(null);
    onDone?.();
  };

  return (
    <div className="place-search">
      <input
        type="search"
        value={query}
        placeholder={t('commute.search')}
        aria-label={t('commute.search')}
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
          <p className="muted small">{t('commute.noResults')}</p>
        ) : (
          <ul className="place-results">
            {results.map((home) => (
              <li key={`${home.lat},${home.lon},${home.label}`}>
                <button type="button" onClick={() => pick(home)}>
                  {home.label}
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

/** Settings → Commute (HSL): the starting point and how early to be there. */
export function CommuteSettings() {
  const s = useStore();
  const { t } = useI18n();
  const home = homeFromSettings(s.settings.commuteHome);
  const [changing, setChanging] = useState(false);
  return (
    <section className="panel commute-settings">
      <h3>
        <Icon name="bus" size={14} /> {t('commute.settingsTitle')}
      </h3>
      {!s.commute.enabled ? (
        <>
          <p>{t('commute.off')}</p>
          <p className="muted">{t('commute.howTo')}</p>
        </>
      ) : (
        <>
          {home && !changing ? (
            <p>
              {t('commute.from', { place: home.label })}{' '}
              <button className="button ghost small" onClick={() => setChanging(true)}>
                {t('commute.change')}
              </button>{' '}
              <button className="button ghost small" onClick={() => store.updateSettings({ commuteHome: null, commuteHidden: true })}>
                {t('commute.remove')}
              </button>
            </p>
          ) : (
            <>
              {!home && <p className="muted">{t('commute.setup')}</p>}
              <HomeSearch onDone={() => setChanging(false)} />
            </>
          )}
          <label className="commute-margin">
            {t('commute.margin')}{' '}
            <input
              type="number"
              min={0}
              max={60}
              value={marginFromSettings(s.settings.commuteMargin)}
              onChange={(e) => store.updateSettings({ commuteMargin: marginFromSettings(e.target.value) })}
            />{' '}
            min
          </label>
        </>
      )}
      <p className="muted small">{t('commute.privacy')}</p>
    </section>
  );
}
