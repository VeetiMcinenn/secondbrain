// The day as one timeline on the Today page: events (subscribed calendars
// too), time reserved for tasks, tasks due at a time and the HSL trips
// between them, in time order. Clashes and free time are marked, what is over
// folds away, and once the day is done it previews tomorrow.
import { useMemo, useState } from 'react';
import { homeFromSettings, shortEventTitle } from '../../core/commute.ts';
import { addDays, msToLocal } from '../../core/time.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { timeLabel } from '../lib/format.ts';
import { durationText } from '../lib/glance.ts';
import { buildTimeline, type Timeline, type TimelineRow } from '../lib/today.ts';
import { AgendaRow, useCalendarEntries } from '../views/CalendarView.tsx';
import { useTodayOption } from '../views/TodayView.tsx';
import { commuteRefresh, CommuteNotes, CommuteSetup, TimelineTrip, useCommuteDay } from './commute.tsx';
import { Icon } from './Icon.tsx';

/** How many of tomorrow's rows the preview shows. */
const PREVIEW = 4;

export function TodayTimeline() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(30_000);
  const nowLocal = msToLocal(now, s.tz);
  const today = s.today();
  const tomorrow = addDays(today, 1);
  const entries = useCalendarEntries(today, tomorrow);

  const tripsOn = useTodayOption('opt:trips');
  const home = homeFromSettings(s.settings.commuteHome);
  const commuteOn = tripsOn && s.commute.enabled && !!home;
  const refresh = commuteRefresh(home, s.settings.commuteMargin, s.version);
  const todays = useCommuteDay(commuteOn ? today : null, refresh);
  const tl = useMemo(() => buildTimeline({ entries, trips: todays.day?.trips ?? [], date: today, nowLocal, tz: s.tz }), [entries, todays.day, today, nowLocal, s.tz]);
  const tomorrows = useCommuteDay(commuteOn && !tl.ahead ? tomorrow : null, refresh);
  const next = useMemo(
    () => (tl.ahead ? null : buildTimeline({ entries, trips: tomorrows.day?.trips ?? [], date: tomorrow, nowLocal: `${tomorrow}T00:00`, free: false, tz: s.tz })),
    [tl.ahead, entries, tomorrows.day, tomorrow],
  );
  const [showEarlier, setShowEarlier] = useState(false);
  const firstTrip = tl.rows.find((r) => r.kind === 'trip' && !r.past);
  const empty = tl.rows.length === 0 && tl.allDay.length === 0;

  const row = (r: TimelineRow, date: string, leave: boolean) => {
    if (r.kind === 'trip') return <TimelineTrip key={r.key} trip={r.trip} past={r.past} now={r.now} leaveChip={leave && r === firstTrip} nowLocal={nowLocal} />;
    if (r.kind === 'free') {
      return (
        <li key={r.key} className={`timeline-free${r.now ? ' now' : ''}`}>
          <span className="agenda-time">{timeLabel(r.start, lang)}</span>
          <span className="timeline-free-text">
            {r.now ? t('today.freeNow', { time: timeLabel(r.end, lang), duration: durationText(r.minutes, lang) }) : t('today.free', { duration: durationText(r.minutes, lang) })}
          </span>
        </li>
      );
    }
    const clash = r.clashes[0];
    return (
      <AgendaRow
        key={r.key}
        entry={r.entry}
        date={date}
        past={r.past}
        now={r.now}
        extra={
          clash && (
            <span className="clash-chip" title={r.clashes.map((c) => c.item.title).join('\n')}>
              <span aria-hidden="true">⚠</span> {t('today.clash', { title: shortEventTitle(clash.item.title) })}
              {r.clashes.length > 1 && ` +${r.clashes.length - 1}`}
            </span>
          )
        }
      />
    );
  };

  return (
    <div className="panel today-timeline">
      <h3>
        <Icon name="calendar" size={14} /> {t('today.agenda')}
        <span className="spacer" />
        <a className="muted small" href={`#/calendar/day/${today}`}>
          {t('nav.calendar')} →
        </a>
      </h3>
      {empty ? (
        <p className="muted timeline-empty">{t('briefing.noEvents')}</p>
      ) : (
        <ul className="rows compact timeline">
          {tl.allDay.map((e) => (
            <AgendaRow key={e.uid} entry={e} date={today} />
          ))}
          {tl.earlier > 0 && (
            <li className="timeline-earlier">
              <button type="button" className="button ghost small" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
                <Icon name="down" size={12} className={showEarlier ? 'flip-up' : undefined} />{' '}
                {showEarlier ? t('today.hideEarlier') : t('today.earlier', { n: tl.earlier })}
              </button>
            </li>
          )}
          {tl.rows.map((r, index) => {
            if (r.past && !showEarlier) return null;
            return index === tl.nowIndex ? [<NowLine key="now" time={nowLocal} />, row(r, today, true)] : row(r, today, true);
          })}
          {!tl.ahead && tl.rows.length > 0 && <li className="timeline-done muted small">{t('briefing.noMore')}</li>}
        </ul>
      )}
      {commuteOn && !todays.day && !todays.error && <p className="muted small">{t('commute.loading')}</p>}
      {commuteOn && <CommuteNotes day={todays.day} error={todays.error} home={home} tomorrow={false} />}
      {next && <Tomorrow tl={next} date={tomorrow} row={row} />}
      {next && commuteOn && tomorrows.error && <CommuteNotes day={null} error={tomorrows.error} home={home} tomorrow />}
      {tripsOn && s.commute.enabled && !home && s.settings.commuteHidden !== true && <CommuteSetup />}
    </div>
  );
}

function NowLine({ time }: { time: string }) {
  const { t, lang } = useI18n();
  return (
    <li className="timeline-now" aria-label={t('today.now')}>
      <span className="agenda-time">{timeLabel(time, lang)}</span>
      <span className="timeline-now-line" />
    </li>
  );
}

/** Once today is over: the start of tomorrow. */
function Tomorrow({ tl, date, row }: { tl: Timeline; date: string; row: (r: TimelineRow, date: string, leave: boolean) => React.ReactNode }) {
  const { t } = useI18n();
  const rows = tl.rows.slice(0, PREVIEW);
  const more = tl.rows.length - rows.length;
  return (
    <div className="timeline-tomorrow">
      <h4>{t('today.tomorrow')}</h4>
      {tl.rows.length === 0 && tl.allDay.length === 0 ? (
        <p className="muted small">{t('briefing.tomorrowFree')}</p>
      ) : (
        <ul className="rows compact timeline">
          {tl.allDay.map((e) => (
            <AgendaRow key={e.uid} entry={e} date={date} />
          ))}
          {rows.map((r) => row(r, date, false))}
        </ul>
      )}
      {more > 0 && (
        <a className="muted small" href={`#/calendar/day/${date}`}>
          {t('today.tomorrowMore', { n: more })} →
        </a>
      )}
    </div>
  );
}
