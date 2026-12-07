// The commute on the Today page: when to leave for the places in today's
// calendar and how to get there by HSL public transport, and back home (from
// GET /api/commute, which plans with Digitransit). After the day's last trip
// it shows tomorrow's. Settings → Commute holds the starting point.
import { useEffect, useState } from 'react';
import { homeFromSettings, marginFromSettings, shortEventTitle, showTomorrow, tripsAhead, type CommuteDay, type CommuteHome, type Leg, type Trip } from '../../core/commute.ts';
import { addDays, minutesBetween, msToLocal } from '../../core/time.ts';
import { api } from '../app/api.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { store, useStore } from '../app/store.ts';
import { ago, timeLabel } from '../lib/format.ts';
import { Icon } from './Icon.tsx';

/** The latest answer for each date, so coming back to Today shows it at once. */
const latest = new Map<string, CommuteDay>();

/** The commute for a date (null: none), read again every 2 minutes and when the calendar changes. */
function useCommuteDay(date: string | null, refresh: string): { day: CommuteDay | null; error: string | null } {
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
          latest.set(date, day);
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

/** Today page: on when a Digitransit key is set; asks for the starting point first. */
export function CommuteCard() {
  const s = useStore();
  if (!s.commute.enabled) return null;
  const home = homeFromSettings(s.settings.commuteHome);
  if (!home) return s.settings.commuteHidden === true ? null : <CommuteSetup />;
  return <CommutePanel home={home} />;
}

function CommutePanel({ home }: { home: CommuteHome }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(30_000);
  const nowLocal = msToLocal(now, s.tz);
  const today = s.today();
  const refresh = `${home.lat},${home.lon},${marginFromSettings(s.settings.commuteMargin)},${s.version}`;
  const todays = useCommuteDay(today, refresh);
  // After the day's last trip, or on a day with nothing to go to: tomorrow's.
  const tomorrow = !!todays.day && showTomorrow(todays.day, nowLocal);
  const tomorrows = useCommuteDay(tomorrow ? addDays(today, 1) : null, refresh);
  const shown = tomorrow ? tomorrows : todays;
  const day = shown.day;
  const trips = day ? (tomorrow ? day.trips.filter((trip) => !trip.past) : tripsAhead(day, nowLocal)) : [];
  // Today's failure stays visible after moving on to tomorrow.
  const error = shown.error ?? day?.error ?? (tomorrow ? (todays.error ?? todays.day?.error ?? null) : null);
  const unplaced = day?.unplaced ?? [];
  const atStart = trips.length === 0 ? (day?.atStart ?? []) : [];

  return (
    <section className="panel commute">
      <h3>
        <Icon name="bus" size={14} /> {t(tomorrow ? 'commute.tomorrow' : 'commute.today')}
        <span className="spacer" />
        {day?.fetchedAt && <span className="muted small">HSL · {ago(day.fetchedAt, now, lang, today, s.tz)}</span>}
      </h3>
      {!day && !error && <p className="muted">{t('commute.loading')}</p>}
      {trips.length > 0 && (
        <ol className="trips">
          {trips.map((trip, i) => (
            <TripRow key={`${trip.kind}|${trip.arriveBy ?? trip.notBefore}`} trip={trip} first={i === 0 && !tomorrow} nowLocal={nowLocal} />
          ))}
        </ol>
      )}
      {day && trips.length === 0 && atStart.length > 0 && (
        // Everything is at the starting point: say so (a school picked as the start looks like this).
        <p>
          {t(tomorrow ? 'commute.atStartTomorrow' : 'commute.atStartToday', { place: home.label })} <a href="#/settings">{t('commute.startHint')}</a>
        </p>
      )}
      {day && trips.length === 0 && atStart.length === 0 && tomorrow && <p className="muted">{t('commute.noneTomorrow')}</p>}
      {unplaced.length > 0 && (
        <p className="muted small">
          {t('commute.unplaced', { places: unplaced.map((u) => `“${u.location.split('\n')[0]}” (${shortEventTitle(u.title)})`).join(', ') })}
        </p>
      )}
      {error && <p className="warn-text small">{t('commute.failed', { error })}</p>}
      <p className="commute-from muted small">
        {t('commute.fromLine', { place: home.label })} · <a href="#/settings">{t('commute.change')}</a>
      </p>
    </section>
  );
}

function TripRow({ trip, first, nowLocal }: { trip: Trip; first: boolean; nowLocal: string }) {
  const { t, lang } = useI18n();
  const it = trip.itinerary;
  const name = (place: Trip['from']) => (place ? place.name : t('commute.home'));
  const leaveIn = first && it ? minutesBetween(nowLocal, it.start) : null;
  return (
    <li className={`trip${trip.lateBy > 0 ? ' late' : ''}`}>
      <div className="trip-head">
        <span className="trip-time">{it ? timeLabel(it.start, lang) : '–'}</span>
        <span className="trip-places">
          {name(trip.from)} → {name(trip.to)}
        </span>
        <span className="spacer" />
        {leaveIn !== null && leaveIn >= -2 && leaveIn <= 90 && (
          <span className={`leave-chip${leaveIn <= 5 ? ' soon' : ''}`}>{leaveIn <= 0 ? t('commute.leaveNow') : t('commute.leaveIn', { n: leaveIn })}</span>
        )}
      </div>
      <p className="trip-sub">
        {it && t('commute.arrive', { time: timeLabel(it.end, lang) })}
        {trip.next && ` · ${t('commute.for', { title: shortEventTitle(trip.next.title), time: timeLabel(trip.next.start, lang) })}`}
        {!trip.next && trip.prev && ` · ${t('commute.after', { title: shortEventTitle(trip.prev.title) })}`}
        {trip.lateBy > 0 && <span className="warn-text"> · {t('commute.late', { n: trip.lateBy })}</span>}
        {trip.stale && ` · ${t('commute.stale')}`}
      </p>
      {it ? <Legs legs={it.legs} /> : <p className="warn-text small">{t(trip.error === 'UNAVAILABLE' ? 'commute.unavailable' : 'commute.noRoute')}</p>}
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

function CommuteSetup() {
  const { t } = useI18n();
  return (
    <section className="panel commute setup">
      <h3>
        <Icon name="bus" size={14} /> {t('commute.settingsTitle')}
      </h3>
      <p className="muted">{t('commute.setup')}</p>
      <HomeSearch />
      <button className="button ghost small" onClick={() => store.updateSettings({ commuteHidden: true })}>
        {t('commute.notNow')}
      </button>
    </section>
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
